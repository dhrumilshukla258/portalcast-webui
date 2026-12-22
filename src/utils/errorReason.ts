import { SIGN_IN } from '../copy.ts';

/** Why a request failed, in words for the viewer (the TV app's userMessage). */
export function errorReason(error: unknown): string | undefined {
  const { message, response } = (error ?? {}) as { message?: string; response?: { status?: number } };
  if (response?.status === 429) return SIGN_IN.tooManyAttempts;
  if (error instanceof TypeError || message === 'Request timed out') return SIGN_IN.cantReachServer;
  return message || undefined;
}
