import {
  REFRESH_COOKIE_NAME,
  clearRefreshCookieOptions,
  refreshCookieOptions,
} from '../config/auth.js';
import { ApiError } from '../utils/ApiError.js';

function setRefreshCookie(res, result) {
  res.cookie(
    REFRESH_COOKIE_NAME,
    result.refreshToken,
    refreshCookieOptions(result.expiresAt),
  );
}

function authResponse(res, result, statusCode = 200) {
  setRefreshCookie(res, result);
  return res.status(statusCode).json({
    success: true,
    data: {
      user: result.user,
      accessToken: result.accessToken,
    },
  });
}

export function createAuthController(authService) {
  return {
    register: async (req, res) => authResponse(
      res,
      await authService.register(req.body),
      201,
    ),

    login: async (req, res) => authResponse(
      res,
      await authService.login(req.body),
    ),

    refresh: async (req, res) => authResponse(
      res,
      await authService.refresh(req.cookies?.[REFRESH_COOKIE_NAME]),
    ),

    logout: async (req, res) => {
      await authService.logout(req.cookies?.[REFRESH_COOKIE_NAME]);
      res.clearCookie(REFRESH_COOKIE_NAME, clearRefreshCookieOptions());
      return res.json({
        success: true,
        data: {},
        message: 'Logged out',
      });
    },

    logoutAll: async (req, res) => {
      await authService.logoutAll(req.auth.userId);
      res.clearCookie(REFRESH_COOKIE_NAME, clearRefreshCookieOptions());
      return res.json({
        success: true,
        data: {},
        message: 'Logged out of all sessions',
      });
    },

    me: async (req, res) => {
      const user = await authService.getUserById(req.auth.userId);
      if (!user) {
        throw new ApiError(401, 'AUTH_REQUIRED', 'Authentication is required');
      }
      return res.json({ success: true, data: { user } });
    },
  };
}
