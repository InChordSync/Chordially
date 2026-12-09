import { ApiError } from './api';

/** Plain-language messages for the failures the sign-in and MFA screens can meet. Never reveals which part was wrong. */
export function signInMessage(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.status === 401) return 'The email or password is incorrect.';
    if (e.status === 429) return 'Too many attempts. Wait a minute and try again.';
    if (e.status === 400) return 'Enter a valid email address and your password.';
    return 'Something went wrong on our side. Try again in a moment.';
  }
  return "Can't reach the server. Check your connection and try again.";
}

export function codeMessage(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.title === 'invalid_code')
      return "That code didn't work. Check the code is current and your device's clock is correct.";
    if (e.title === 'locked' || e.status === 429)
      return 'Too many attempts. Wait 15 minutes, then sign in again.';
    if (e.status === 400) return 'Enter the 6-digit code.';
    return 'Something went wrong on our side. Try again in a moment.';
  }
  return "Can't reach the server. Check your connection and try again.";
}

export function describeError(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.status === 403) return "You don't have permission to see this.";
    return 'The server could not complete the request.';
  }
  return "Can't reach the server. Check your connection and try again.";
}
