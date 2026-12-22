/** A new access token, or none: `ended` when the server no longer takes the refresh token. */
export type Refreshed = { token: string } | { token: null; ended: boolean };

interface Tokens {
  get: (key: string) => string | null;
  set: (key: string, value: string) => void;
}

/** Whose access token this is (not checked: the server does that). */
function userOf(token: string): unknown {
  try {
    return JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).userId;
  } catch {
    return undefined;
  }
}

/**
 * Gets a new pair of tokens after `used` (an access token) got a 401. Tabs share the stored tokens:
 * what another tab got meanwhile is used, and after signing out nothing is stored. Only 400 and 401
 * end the session; anything else is an outage, as in the TV app's TokenRefresher.
 */
export async function refreshTokens(
  used: string | null,
  tokens: Tokens,
  post: (refreshToken: string) => Promise<{ status: number; data?: { accessToken?: string; refreshToken?: string } }>,
): Promise<Refreshed> {
  /** Another tab's, when it is this viewer's. */
  const stored = (): Refreshed | null => {
    const token = tokens.get('auth_token');
    if (!token || !used || token === used) return null;
    const user = userOf(token);
    return user !== undefined && user === userOf(used) ? { token } : { token: null, ended: false };
  };

  const sent = tokens.get('refresh_token');
  if (!sent) return { token: null, ended: true };
  const already = stored();
  if (already) return already;

  const answer = await post(sent).catch(() => null);
  // Signed out, signed in again or refreshed by another tab while this was asked.
  if (tokens.get('refresh_token') !== sent) return stored() ?? { token: null, ended: false };
  if (answer?.status === 400 || answer?.status === 401) return { token: null, ended: true };
  const token = answer?.status === 200 ? answer.data?.accessToken : undefined;
  if (!token) return { token: null, ended: false };
  tokens.set('auth_token', token);
  if (answer?.data?.refreshToken) tokens.set('refresh_token', answer.data.refreshToken);
  return { token };
}
