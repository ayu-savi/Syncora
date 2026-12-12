import { env } from './env.js';
import { ApiError } from '../utils/ApiError.js';

export const ACCESS_TOKEN_LIFETIME_SECONDS = 15 * 60;
export const SESSION_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;
export const REFRESH_COOKIE_NAME = 'syncora_refresh';

export function getAccessTokenSecret() {
  if (!env.JWT_ACCESS_SECRET) {
    throw new ApiError(
      500,
      'AUTH_CONFIGURATION_ERROR',
      'Authentication is not configured',
    );
  }

  return env.JWT_ACCESS_SECRET;
}

function useSecureCookie() {
  if (env.COOKIE_SECURE === 'true') return true;
  if (env.COOKIE_SECURE === 'false') return false;
  return env.NODE_ENV === 'production';
}

export function refreshCookieOptions(expiresAt) {
  return {
    httpOnly: true,
    secure: useSecureCookie(),
    sameSite: 'lax',
    path: '/api/auth',
    expires: expiresAt,
    maxAge: Math.max(0, expiresAt.getTime() - Date.now()),
  };
}

export function clearRefreshCookieOptions() {
  return {
    httpOnly: true,
    secure: useSecureCookie(),
    sameSite: 'lax',
    path: '/api/auth',
  };
}
