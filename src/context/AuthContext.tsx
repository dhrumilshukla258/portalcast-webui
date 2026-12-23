import { endProgress } from '@/api/progress';
import { createPreferenceChanger } from '@/utils/preferenceChanger';
import { clearSnapshots } from '@/utils/startSnapshot';
import { keepIfSame } from '@/utils/pageReturn';
import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useMemo,
  useRef,
} from 'react';
import { logout as serverLogout } from '@/api/endpoints/auth';
import { clearResponseCache } from '@/api/responseCache';
import { webPlatformAdapter } from '@/api/platform';
import type { User } from '@/api/types/user';
import {
  getUserProfile,
  loginWithCredentials as apiLoginWithCredentials,
  loginWithJellyfin as apiLoginWithJellyfin,
  loginWithGoogle as apiLoginWithGoogle,
  updateUserPreferences,
  syncUserProgress,
} from '@/api/endpoints/auth';

export type { User };

const authStorage = webPlatformAdapter.storage;

interface AuthContextType {
  token: string | null;
  refreshToken: string | null;
  user: User | null;
  loading: boolean;
  loginWithGoogle: (idToken: string) => Promise<void>;
  loginWithCredentials: (email: string, password: string) => Promise<void>;
  loginWithJellyfin: (username: string, password: string) => Promise<void>;
  logout: () => void;
  updatePreferences: (
    newPrefs: Partial<User['preferences']>
  ) => Promise<User['preferences']>;
  /** For lists and maps, made from the account's own (utils/preferenceChanger.ts); null: not saved, `failed` hears why. */
  changePreferences: (
    make: (now: User['preferences']) => Partial<User['preferences']>,
    failed?: (error: unknown) => void
  ) => Promise<User['preferences'] | null>;
  syncProgress: (
    mediaId: string,
    progress: number,
    completed: boolean
  ) => Promise<void>;
  isLoggedIn: boolean;
  refreshProfile: () => Promise<void>;

}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [token, setToken] = useState<string | null>(() =>
    authStorage.get('auth_token')
  );
  const [refreshToken, setRefreshToken] = useState<string | null>(() =>
    authStorage.get('refresh_token')
  );
  const [user, setUser] = useState<User | null>(() => {
    try {
      const savedUser = authStorage.get('auth_user');
      return savedUser ? JSON.parse(savedUser) : null;
    } catch {
      return null;
    }
  });
  const [loading, setLoading] = useState(true);
  /** Counts endings of a session: an answer asked for before one is the last viewer's. */
  const session = useRef(0);

  const [preferenceChanger] = useState(() =>
    createPreferenceChanger<User['preferences']>({
      read: async () => (await getUserProfile()).preferences || {},
      save: async (patch) => {
        const mine = session.current;
        const { preferences } = await updateUserPreferences(patch);
        if (!preferences) throw new Error('Preferences not saved');
        if (mine !== session.current) return preferences;
        setUser((prev) => {
          if (!prev) return prev;
          const next = { ...prev, preferences };
          authStorage.set('auth_user', JSON.stringify(next));
          return next;
        });
        return preferences;
      },
    })
  );
  const changePreferences = useCallback<AuthContextType['changePreferences']>(
    (make, failed) => (token ? preferenceChanger.change(make, failed) : Promise.resolve(null)),
    [token, preferenceChanger]
  );

  const refreshProfile = useCallback(async () => {
    if (!token) return;
    const mine = session.current;
    try {
      const profile = await getUserProfile();
      if (profile && mine === session.current) {
        // Asked for each time the page comes back: the same answer draws nothing again. Who has a clock
        // looks at it itself then (TvChannelList); the rest goes by user.id.
        setUser((had) => keepIfSame<User | null>(had, profile));
        authStorage.set('auth_user', JSON.stringify(profile));
      }
    } catch (error) {
      console.error('Failed to refresh user profile:', error);
    }
  }, [token]);

  useEffect(() => {
    const initializeAuth = async () => {
      if (token) {
        await refreshProfile();
      }
      setLoading(false);
    };
    initializeAuth();
  }, [token, refreshProfile]);

  // Preferences (category order/last-selected, etc.) are cached to
  // localStorage per-device and only re-synced from the server on
  // initial load. Without this, switching back to a tab/app after
  // reordering categories on another device keeps showing this
  // device's stale cached preferences indefinitely.
  useEffect(() => {
    if (!token) return;
    let askedAt = 0;
    const onVisible = () => {
      // Coming back to a tab sends both events: one request.
      if (document.visibilityState !== 'visible' || Date.now() - askedAt < 1000) return;
      askedAt = Date.now();
      refreshProfile();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [token, refreshProfile]);

  const loginWithGoogle = useCallback(async (idToken: string) => {
    try {
      // clientType is resolved once at adapter-construction time via
      // isTizenDevice() (see @/api/platform) rather than the previous
      // inline window.tizen/viewport heuristic. The wire value sent to the
      // server ('tv' | 'web') is preserved.
      const clientType = webPlatformAdapter.clientType === 'web' ? 'web' : 'tv';
      const data = await apiLoginWithGoogle(idToken, clientType);

      if (data) {
        const {
          accessToken,
          refreshToken: newRefreshToken,
          user: userData,
        } = data;
        setToken(accessToken);
        setRefreshToken(newRefreshToken);
        setUser(userData);

        authStorage.set('auth_token', accessToken);
        authStorage.set('refresh_token', newRefreshToken);
        authStorage.set('auth_user', JSON.stringify(userData));
      }
    } catch (error) {
      console.error('Google Sign-In failed:', error);
      throw error;
    }
  }, []);

  const loginWithCredentials = useCallback(async (email: string, password: string) => {
    try {
      const clientType = webPlatformAdapter.clientType === 'tizen' ? 'tv' : 'web';
      const data = await apiLoginWithCredentials(email, password, clientType);

      if (data) {
        const {
          accessToken,
          refreshToken: newRefreshToken,
          user: userData,
        } = data;
        setToken(accessToken);
        setRefreshToken(newRefreshToken);
        setUser(userData);

        authStorage.set('auth_token', accessToken);
        authStorage.set('refresh_token', newRefreshToken);
        authStorage.set('auth_user', JSON.stringify(userData));
      }
    } catch (error) {
      console.error('Credentials login failed:', error);
      throw error;
    }
  }, []);

  const loginWithJellyfin = useCallback(async (username: string, password: string) => {
    const clientType = webPlatformAdapter.clientType === 'tizen' ? 'tv' : 'web';
    const data = await apiLoginWithJellyfin(username, password, clientType);
    if (!data) return;
    const { accessToken, refreshToken: newRefreshToken, user: userData } = data;
    setToken(accessToken);
    setRefreshToken(newRefreshToken);
    setUser(userData);
    authStorage.set('auth_token', accessToken);
    authStorage.set('refresh_token', newRefreshToken);
    authStorage.set('auth_user', JSON.stringify(userData));
  }, []);

  const endSession = useCallback((signedOut: boolean) => {
    session.current += 1;
    setToken(null);
    setRefreshToken(null);
    setUser(null);

    // Read before it is removed: the session is ended on the server too (ignored by older servers);
    // never block sign-out on it.
    const rt = authStorage.get('refresh_token');
    authStorage.remove('auth_token');
    authStorage.remove('refresh_token');
    if (rt) void serverLogout(rt).catch(() => undefined);
    authStorage.remove('auth_user');
    clearResponseCache();
    // The saved Home and progress of this user go too (utils/startSnapshot.ts).
    endProgress(signedOut);
    preferenceChanger.forget();
    clearSnapshots();

    window.location.hash = '/home';
  }, [preferenceChanger]);
  const logout = useCallback(() => endSession(true), [endSession]);

  const updatePreferences = useCallback(async (newPrefs: Partial<User['preferences']>) => {
    if (!token || !user) return {};
    const mine = session.current;
    try {
      const data = await updateUserPreferences(newPrefs);
      if (data?.preferences && mine === session.current) {
        const updatedUser = {
          ...user,
          preferences: data.preferences,
        };
        setUser(updatedUser);
        authStorage.set('auth_user', JSON.stringify(updatedUser));
        return data.preferences;
      }
    } catch (error) {
      console.error('Failed to sync preferences:', error);
    }
    return user?.preferences || {};
  }, [token, user]);

  const syncProgress = useCallback(async (
    mediaId: string,
    progress: number,
    completed: boolean
  ) => {
    if (!token) return;
    try {
      await syncUserProgress(mediaId, progress, completed);
    } catch (error) {
      console.error('Failed to sync progress:', error);
    }
  }, [token]);



  // Tabs share the token: another one signed in as somebody else, or out. What this one still has to
  // store must not go out with that token.
  useEffect(() => {
    if (!user) return;
    const onStorage = (event: StorageEvent) => {
      if (event.key !== 'auth_user' && event.key !== null) return;
      let now: User | null = null;
      try {
        now = JSON.parse(authStorage.get('auth_user') || 'null');
      } catch {
        // Unreadable: as signed out.
      }
      if (now?.id === user.id) return;
      endProgress(false);
      preferenceChanger.forget();
      window.location.reload();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [user, preferenceChanger]);

  // The API client got a new token (the socket joins with it).
  useEffect(() => {
    const onRefreshed = () => {
      // Not after signing out meanwhile.
      setToken((old) => old && authStorage.get('auth_token'));
      setRefreshToken((old) => old && authStorage.get('refresh_token'));
    };
    window.addEventListener('auth-refreshed', onRefreshed);
    return () => window.removeEventListener('auth-refreshed', onRefreshed);
  }, []);

  // Listen to token expiry event from API client
  useEffect(() => {
    const handleAuthExpired = () => endSession(false);
    window.addEventListener('auth-expired', handleAuthExpired);
    return () => {
      window.removeEventListener('auth-expired', handleAuthExpired);
    };
  }, [endSession]);

  // Memoized so consumers only re-render when a value they actually read
  // changes — AuthProvider wraps the whole app, so an unmemoized literal
  // here would force every consumer to re-render on any state change in
  // this provider, including ones only interested in e.g. `token`.
  const value = useMemo<AuthContextType>(
    () => ({
      token,
      refreshToken,
      user,
      loading,
      loginWithGoogle,
      loginWithCredentials,
      loginWithJellyfin,
      logout,
      updatePreferences,
      changePreferences,
      syncProgress,
      isLoggedIn: !!token,
      refreshProfile,
    }),
    [
      token,
      refreshToken,
      user,
      loading,
      loginWithGoogle,
      loginWithCredentials,
      loginWithJellyfin,
      logout,
      updatePreferences,
      changePreferences,
      syncProgress,
      refreshProfile,
    ]
  );

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
};

// eslint-disable-next-line react-refresh/only-export-components
export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
