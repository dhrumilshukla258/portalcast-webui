import JellyfinSignIn from '@/components/molecules/JellyfinSignIn';
import FirstStartSetup from '@/components/organisms/auth/FirstStartSetup';
import { useState, useEffect, useRef, useCallback } from 'react';
import { api } from '@/api/client';
import { useNavigate, useSearchParams } from '@/router';
import { useAuth } from '@/context/AuthContext';
import { toast } from 'react-toastify';
import { Loader2, RefreshCw, KeyRound, Mail, ShieldAlert, User } from '@/components/ui/icons';
import { isTvApp } from '@/utils/helpers';
import { PasswordStrengthChecklist } from '@/components/molecules/PasswordStrengthChecklist';
import { useLoginForm } from '@/hooks/useLoginForm';
import { useTVDeviceFlow } from '@/hooks/useTVDeviceFlow';
import { useTheme } from '@/themes/theme';
import { SIGN_IN } from '@/copy';
import { loadGoogleSignIn } from '@/utils/googleSignIn';

export default function Login() {
  const { isLoggedIn, loginWithGoogle, loginWithCredentials } = useAuth();
  const theme = useTheme();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const redirectPath = searchParams.get('redirect') || '/';
  // Arriving here via /verify's not-logged-in bounce means the visitor
  // already has a device code to type in on /verify — they need real
  // credentials, not a second TV pairing code. Without this, picking the QR
  // tab here starts an unrelated new code that, once approved from another
  // device, reloads this same /login?redirect=/verify URL and bounces
  // straight back to /verify instead of into the app.
  const isVerifyRedirect = redirectPath.startsWith('/verify');

  // State to toggle between Web Credentials and TV QR login flows
  const [activeTab, setActiveTab] = useState<'web' | 'tv' | 'forgot' | 'reset'>(
    isVerifyRedirect ? 'web' : isTvApp() ? 'tv' : 'web'
  );

  const {
    isSignUp,
    nameInput,
    setNameInput,
    emailInput,
    setEmailInput,
    passwordInput,
    setPasswordInput,
    credsLoading,
    credsError,
    signupSuccess,
    clearMessages,
    handleCredentialsSubmit,
    toggleMode,
    handleForgotPasswordSubmit,
    handleResetPasswordSubmit,
    passChecks,
  } = useLoginForm({
    loginWithCredentials,
    navigate,
    redirectPath,
    setActiveTab,
    resetToken: searchParams.get('token'),
  });

  const { deviceFlow, deviceStatus, startTVDeviceFlow, qrCodeUrl } = useTVDeviceFlow({
    activeTab,
    isLoggedIn,
  });

  // Automatically forward if already logged in.
  // `replace: true` is required here — a plain push means every mount of
  // this effect (e.g. landing back on /login via the browser Back button)
  // pushes ANOTHER forward history entry, so Back always re-lands on /login
  // and immediately re-bounces forward again, trapping the user in a loop
  // that never reaches whatever page came before Login.
  useEffect(() => {
    if (isLoggedIn) {
      navigate(redirectPath, { replace: true });
    }
  }, [isLoggedIn, navigate, redirectPath]);

  // Check for reset token in URL on mount
  useEffect(() => {
    const token = searchParams.get('token');
    if (token) {
      setActiveTab('reset');
    }
  }, [searchParams]);

  // Spatial arrow-key keyboard navigation for Login form inputs, tabs, and buttons
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const active = document.activeElement as HTMLElement;
      const focusableSelectors = 'input, button, [role="button"], a, #google-signin-btn';
      const focusables = Array.from(
        document.querySelectorAll(focusableSelectors)
      ).filter((el) => {
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      }) as HTMLElement[];

      if (focusables.length === 0) return;
      const index = focusables.indexOf(active);

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        const nextIdx = index + 1 < focusables.length ? index + 1 : 0;
        focusables[nextIdx].focus();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        const prevIdx = index - 1 >= 0 ? index - 1 : focusables.length - 1;
        focusables[prevIdx].focus();
      } else if (e.key === 'ArrowLeft' && active.tagName !== 'INPUT') {
        e.preventDefault();
        const prevIdx = index - 1 >= 0 ? index - 1 : focusables.length - 1;
        focusables[prevIdx].focus();
      } else if (e.key === 'ArrowRight' && active.tagName !== 'INPUT') {
        e.preventDefault();
        const nextIdx = index + 1 < focusables.length ? index + 1 : 0;
        focusables[nextIdx].focus();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeTab, isSignUp]);

  // Google Sign-In button rendering
  const googleBtnRef = useRef<HTMLDivElement | null>(null);
  const [googleLoading, setGoogleLoading] = useState(false);

  interface GoogleCredentialResponse {
    credential: string;
  }

  // Handle Google Token Callback
  const handleCredentialResponse = useCallback(async (response: GoogleCredentialResponse) => {
    setGoogleLoading(true);
    try {
      await loginWithGoogle(response.credential);
      toast.success('Successfully logged in!');
      navigate(redirectPath, { replace: true });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } catch (err: any) {
      // Extract the exact error message sent from the backend response
      const backendMessage = err.response?.data?.error;
      const defaultMessage = err.message || 'Authentication failed. Make sure your email is pre-registered.';

      // A brand-new, not-yet-registered email is auto-created as a pending
      // account and the backend responds with a distinct "request submitted"
      // message (see server src/routes/account/auth.ts) rather than a hard
      // failure. Surface that as an informational confirmation instead of
      // the generic red error toast used for real auth failures.
      if (backendMessage && /request for access has been submitted/i.test(backendMessage)) {
        toast.info(backendMessage, { autoClose: 8000 });
      } else if (backendMessage) {
        toast.error(backendMessage);
      } else {
        toast.error(defaultMessage);
      }
    } finally {
      setGoogleLoading(false);
    }
  }, [loginWithGoogle, navigate, redirectPath]);

  // Google client id: baked in at build time if VITE_GOOGLE_CLIENT_ID was set, otherwise
  // fetched from the server (it is set there as GOOGLE_CLIENT_ID; the id is public by nature).
  const [googleClientId, setGoogleClientId] = useState<string | undefined>(
    import.meta.env.VITE_GOOGLE_CLIENT_ID || undefined
  );
  useEffect(() => {
    if (googleClientId) return;
    let cancelled = false;
    api
      .get<{ clientId: string | null }>('/auth/google/client-id')
      .then((r) => {
        if (!cancelled && r.data?.clientId) setGoogleClientId(r.data.clientId);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [googleClientId]);

  // First start: no admin account on the server yet (FirstStartSetup).
  const [setup, setSetup] = useState<{ needsSetup: boolean; minPasswordLength: number } | null>(null);
  useEffect(() => {
    let cancelled = false;
    api
      .get<{ needsSetup: boolean; minPasswordLength: number }>('/auth/setup/status')
      .then((r) => {
        if (!cancelled && r.data) setSetup(r.data);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  // Setup Google Sign-in button
  useEffect(() => {
    if (activeTab !== 'web' || isLoggedIn || isSignUp || !googleClientId) return;

    const win = window as typeof window & {
      google?: {
        accounts?: {
          id?: {
            initialize: (config: { client_id: string; callback: (res: GoogleCredentialResponse) => void }) => void;
            renderButton: (el: HTMLElement, opts: { theme: string; size: string; text: string; shape: string; width: string }) => void;
          };
        };
      };
    };

    const initGoogle = () => {
      if (!cancelled && win.google?.accounts?.id) {
        win.google.accounts.id.initialize({
          client_id: googleClientId,
          callback: handleCredentialResponse,
        });

        if (googleBtnRef.current) {
          win.google.accounts.id.renderButton(googleBtnRef.current, {
            theme: theme === 'minimal' ? 'filled_black' : 'filled_blue',
            size: 'large',
            text: 'signin_with',
            shape: 'rectangular',
            width: '280',
          });
        }
      }
    };

    let cancelled = false;
    loadGoogleSignIn().then(initGoogle, () => undefined);
    return () => { cancelled = true; };
  }, [activeTab, isLoggedIn, isSignUp, handleCredentialResponse, googleClientId, theme]);

  return (
    <div className="min-h-screen app-bg flex flex-col justify-center items-center px-4 font-sans text-fg-soft">
      <div className={`${isTvApp() ? 'max-w-2xl p-6' : 'max-w-md p-8'} w-full bg-panel border border-line rounded-3xl shadow-2xl flex flex-col items-center`}>

        {/* Logo */}
        <div className={`flex items-center ${isTvApp() ? 'mb-3' : 'mb-6'}`}>
          <img
            src="/portalcast-logo.svg"
            className="w-28 sm:w-32 cursor-pointer"
            alt="PortalCast"
            onClick={() => navigate('/')}
          />
        </div>

        {setup?.needsSetup ? (
          <FirstStartSetup
            minPasswordLength={setup.minPasswordLength}
            onCreated={async (email, password) => {
              await loginWithCredentials(email, password);
              navigate('/admin', { replace: true });
            }}
          />
        ) : (
        <>
        {/* Tab Switcher — QR/TV option hidden when arriving via /verify's
            login bounce, since generating a second code there would only
            loop back to /verify instead of into the app (see isVerifyRedirect above) */}
        {(activeTab === 'web' || activeTab === 'tv') && !isVerifyRedirect && (
          <div className="flex w-full bg-page p-1.5 rounded-2xl border border-divider/80 mb-6">
            <button
              onClick={() => setActiveTab('web')}
              className={`flex-1 py-2.5 text-xs font-bold rounded-xl transition-all duration-300 cursor-pointer ${
                activeTab === 'web'
                  ? 'ui-brand shadow-lg shadow-accent/10'
                  : 'text-fg-muted hover:text-fg-soft'
              }`}
            >
              Credentials
            </button>
            <button
              onClick={() => setActiveTab('tv')}
              className={`flex-1 py-2.5 text-xs font-bold rounded-xl transition-all duration-300 cursor-pointer ${
                activeTab === 'tv'
                  ? 'ui-brand shadow-lg shadow-accent/10'
                  : 'text-fg-muted hover:text-fg-soft'
              }`}
            >
              Sign-in via QR
            </button>
          </div>
        )}

        {/* Web Tab Content */}
        {activeTab === 'web' && (
          <div className="w-full flex flex-col py-2 text-left">
            <h2 className="text-xl font-bold text-center mb-2">
              {isSignUp ? 'Create Account' : 'Welcome Back'}
            </h2>
            <p className="text-fg-muted text-sm text-center mb-6">
              {isSignUp
                ? 'Sign up to request access to the streaming portal.'
                : 'Sign in with your email credentials or Google account.'}
            </p>

            <form onSubmit={handleCredentialsSubmit} className="space-y-4 w-full">
              {isSignUp && (
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-fg-muted uppercase tracking-wider">Full Name</label>
                  <div className="relative">
                    <User className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-fg-subtle" />
                    <input
                      type="text"
                      value={nameInput}
                      onChange={(e) => {
                        setNameInput(e.target.value);
                        clearMessages();
                      }}
                      placeholder="John Doe"
                      className="w-full bg-page border border-line hover:border-line focus:border-focus rounded-2xl py-3 pl-11 pr-4 text-sm text-fg-soft focus:outline-hidden transition-all duration-300"
                      required
                    />
                  </div>
                </div>
              )}

              <div className="space-y-1">
                <label className="text-xs font-semibold text-fg-muted uppercase tracking-wider">Email Address</label>
                <div className="relative">
                  <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-fg-subtle" />
                  <input
                    type="email"
                    value={emailInput}
                    onChange={(e) => {
                      setEmailInput(e.target.value);
                      clearMessages();
                    }}
                    placeholder="name@example.com"
                    className="w-full bg-page border border-line hover:border-line focus:border-focus rounded-2xl py-3 pl-11 pr-4 text-sm text-fg-soft focus:outline-hidden transition-all duration-300"
                    required
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-semibold text-fg-muted uppercase tracking-wider">Password</label>
                <div className="relative">
                  <KeyRound className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-fg-subtle" />
                  <input
                    type="password"
                    value={passwordInput}
                    onChange={(e) => {
                      setPasswordInput(e.target.value);
                      clearMessages();
                    }}
                    placeholder="••••••••"
                    className="w-full bg-page border border-line hover:border-line focus:border-focus rounded-2xl py-3 pl-11 pr-4 text-sm text-fg-soft focus:outline-hidden transition-all duration-300"
                    required
                  />
                </div>
              </div>

              {isSignUp && passwordInput.length > 0 && (
                <PasswordStrengthChecklist checks={passChecks} />
              )}

              {credsError && (
                <div className="w-full bg-red-500/10 border border-red-500/20 rounded-2xl p-4 flex items-start space-x-3 text-left">
                  <ShieldAlert className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
                  <span className="text-sm text-red-400 leading-snug">
                    {credsError}
                    {credsError === SIGN_IN.wrongLogin && !isSignUp && googleClientId && (
                      <span className="block mt-1 text-fg-muted">{SIGN_IN.googleHint}</span>
                    )}
                  </span>
                </div>
              )}

              {signupSuccess && (
                <div className="w-full bg-emerald-500/10 border border-emerald-500/20 rounded-2xl p-4 flex items-start space-x-3 text-left">
                  <span className="text-sm text-emerald-400 leading-snug">{signupSuccess}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={credsLoading}
                className="w-full py-3.5 rounded-2xl ui-brand hover:brightness-110 font-semibold transition-all duration-300 shadow-xl shadow-accent/10 hover:shadow-accent/20 flex items-center justify-center space-x-2 disabled:opacity-50 cursor-pointer"
              >
                {credsLoading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>{isSignUp ? 'Signing Up...' : 'Signing In...'}</span>
                  </>
                ) : (
                  <span>{isSignUp ? 'Request Access' : 'Log In'}</span>
                )}
              </button>
            </form>

            <div className="mt-4 text-center text-sm">
              <span className="text-fg-muted">
                {isSignUp ? 'Already have an account?' : "Don't have an account?"}
              </span>
              <button
                onClick={toggleMode}
                className="text-accent hover:text-accent font-semibold cursor-pointer underline ml-1 bg-transparent border-none p-0 inline focus:outline-hidden"
              >
                {isSignUp ? 'Log In' : 'Sign Up'}
              </button>
            </div>

            {!isSignUp && (
              <div className="text-center mt-2">
                <button
                  type="button"
                  onClick={() => { setActiveTab('forgot'); clearMessages(); }}
                  className="text-xs text-fg-muted hover:text-accent transition-colors duration-250 cursor-pointer"
                >
                  Forgot password?
                </button>
              </div>
            )}

            {!isSignUp && googleClientId && (
              <>
                <div className="relative flex py-5 items-center w-full">
                  <div className="grow border-t border-divider/80"></div>
                  <span className="shrink mx-4 text-fg-subtle text-xs font-semibold uppercase tracking-wider">or sign in with</span>
                  <div className="grow border-t border-divider/80"></div>
                </div>

                {googleLoading ? (
                  <div className="flex flex-col items-center space-y-3 py-2 w-full">
                     <Loader2 className="w-6 h-6 text-accent animate-spin" />
                     <span className="text-xs text-fg-subtle">Verifying credentials...</span>
                  </div>
                ) : (
                  <div ref={googleBtnRef} id="google-signin-btn" className="w-full flex justify-center min-h-[44px]"></div>
                )}
              </>
            )}

            {!isSignUp && <JellyfinSignIn onSignedIn={() => navigate(redirectPath, { replace: true })} />}
          </div>
        )}

        {/* TV Tab Content */}
        {activeTab === 'tv' && (
          <div className="w-full flex flex-col items-center py-2">
            <h2 className="text-xl font-bold mb-2">Sign In via QR Code</h2>
            <p className="text-fg-muted text-sm text-center mb-6">
              Scan the QR code or visit the link on another device to authorize this browser session.
            </p>

            {deviceStatus === 'loading' && (
              <div className="flex flex-col items-center py-10 space-y-4">
                <Loader2 className="w-10 h-10 text-accent animate-spin" />
                <span className="text-sm text-fg-subtle">{SIGN_IN.generatingCode}</span>
              </div>
            )}

            {deviceStatus === 'pending' && deviceFlow && (
              <div className="flex flex-col items-center w-full space-y-6">
                {/* QR Code Container (on a TV the code stands beside it: the card must fit 1280x720) */}
                <div className={isTvApp() ? 'flex w-full items-center justify-center gap-6' : 'flex w-full flex-col items-center space-y-6'}>
                <div className="p-3 bg-page border border-line rounded-2xl shadow-inner">
                  {qrCodeUrl && (
                    <img
                      src={qrCodeUrl}
                      alt="QR Code to scan"
                      className={`w-[180px] h-[180px] rounded-lg${theme === 'minimal' ? ' grayscale' : ''}`}
                    />
                  )}
                </div>

                {/* User Authorization Code */}
                <div className={`text-center ${isTvApp() ? 'flex-1' : 'w-full'} bg-page border border-divider/80 rounded-2xl py-4`}>
                  <div className="text-xs text-fg-subtle tracking-wider uppercase mb-1">Authorization Code</div>
                  <div className="text-3xl font-mono font-extrabold tracking-widest text-accent select-all">
                    {deviceFlow.userCode}
                  </div>
                </div>
                </div>

                <div className="text-xs text-fg-subtle flex items-center space-x-1.5">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-accent" />
                  <span>{SIGN_IN.waitingForApproval}</span>
                </div>
              </div>
            )}

            {deviceStatus === 'expired' && (
              <div className="flex flex-col items-center py-8 space-y-4 text-center">
                <p className="text-red-400 text-sm">{SIGN_IN.codeExpired}</p>
                <button
                  onClick={startTVDeviceFlow}
                  className="px-5 py-2.5 rounded-xl ui-brand hover:brightness-110 font-medium text-sm transition-all duration-300 flex items-center space-x-2 shadow-lg shadow-accent/10"
                >
                  <RefreshCw className="w-4 h-4" />
                  <span>{SIGN_IN.generateNewCode}</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* Forgot Password View */}
        {activeTab === 'forgot' && (
          <div className="w-full flex flex-col py-2 text-left animate-in fade-in duration-200">
            <h2 className="text-xl font-bold text-center mb-2">Reset Password</h2>
            <p className="text-fg-muted text-sm text-center mb-6">
              Enter your email address to request a secure password reset link.
            </p>
            <form onSubmit={handleForgotPasswordSubmit} className="space-y-4 w-full">
              <div className="space-y-1">
                <label className="text-xs font-semibold text-fg-muted uppercase tracking-wider">Email Address</label>
                <div className="relative">
                  <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-fg-subtle" />
                  <input
                    type="email"
                    value={emailInput}
                    onChange={(e) => {
                      setEmailInput(e.target.value);
                      clearMessages();
                    }}
                    placeholder="name@example.com"
                    className="w-full bg-page border border-line hover:border-line focus:border-focus rounded-2xl py-3 pl-11 pr-4 text-sm text-fg-soft focus:outline-hidden transition-all duration-300"
                    required
                  />
                </div>
              </div>

              {credsError && (
                <div className="w-full bg-red-500/10 border border-red-500/20 rounded-2xl p-4 flex items-start space-x-3 text-left">
                  <ShieldAlert className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
                  <span className="text-sm text-red-400 leading-snug">{credsError}</span>
                </div>
              )}

              {signupSuccess && (
                <div className="w-full bg-emerald-500/10 border border-emerald-500/20 rounded-2xl p-4 flex items-start space-x-3 text-left">
                  <span className="text-sm text-emerald-400 leading-snug">{signupSuccess}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={credsLoading}
                className="w-full py-3.5 rounded-2xl ui-brand hover:brightness-110 font-semibold transition-all duration-300 shadow-xl shadow-accent/10 hover:shadow-accent/20 flex items-center justify-center space-x-2 disabled:opacity-50 cursor-pointer text-sm"
              >
                {credsLoading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Sending Reset Link...</span>
                  </>
                ) : (
                  <span>Send Reset Link</span>
                )}
              </button>
            </form>

            <div className="mt-6 text-center text-sm">
              <button
                onClick={() => { setActiveTab('web'); clearMessages(); }}
                className="text-accent hover:text-accent font-semibold cursor-pointer underline bg-transparent border-none p-0 inline focus:outline-hidden"
              >
                Back to Login
              </button>
            </div>
          </div>
        )}

        {/* Reset Password View */}
        {activeTab === 'reset' && (
          <div className="w-full flex flex-col py-2 text-left animate-in fade-in duration-200">
            <h2 className="text-xl font-bold text-center mb-2">Create New Password</h2>
            <p className="text-fg-muted text-sm text-center mb-6">
              Enter your new secure password below to finalize your reset.
            </p>
            <form onSubmit={handleResetPasswordSubmit} className="space-y-4 w-full">
              <div className="space-y-1">
                <label className="text-xs font-semibold text-fg-muted uppercase tracking-wider">New Password</label>
                <div className="relative">
                  <KeyRound className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-fg-subtle" />
                  <input
                    type="password"
                    value={passwordInput}
                    onChange={(e) => {
                      setPasswordInput(e.target.value);
                      clearMessages();
                    }}
                    placeholder="••••••••"
                    className="w-full bg-page border border-line hover:border-line focus:border-focus rounded-2xl py-3 pl-11 pr-4 text-sm text-fg-soft focus:outline-hidden transition-all duration-300"
                    required
                  />
                </div>
              </div>

              {passwordInput.length > 0 && (
                <PasswordStrengthChecklist checks={passChecks} />
              )}

              {credsError && (
                <div className="w-full bg-red-500/10 border border-red-500/20 rounded-2xl p-4 flex items-start space-x-3 text-left">
                  <ShieldAlert className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
                  <span className="text-sm text-red-400 leading-snug">{credsError}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={credsLoading}
                className="w-full py-3.5 rounded-2xl ui-brand hover:brightness-110 font-semibold transition-all duration-300 shadow-xl shadow-accent/10 hover:shadow-accent/20 flex items-center justify-center space-x-2 disabled:opacity-50 cursor-pointer text-sm"
              >
                {credsLoading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Resetting Password...</span>
                  </>
                ) : (
                  <span>Reset Password</span>
                )}
              </button>
            </form>
          </div>
        )}
        </>
        )}
      </div>
    </div>
  );
}
