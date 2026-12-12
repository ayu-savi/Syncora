import { ApiError } from '../utils/ApiError.js';
import { verifyAccessToken } from '../utils/jwt.js';

function unauthorized() {
  return new ApiError(401, 'AUTH_REQUIRED', 'Authentication is required');
}

export function authenticate(req, _res, next) {
  const authorization = req.get('authorization');
  const match = typeof authorization === 'string'
    ? /^Bearer ([^\s]+)$/i.exec(authorization)
    : null;

  if (!match) {
    return next(unauthorized());
  }

  let claims;
  try {
    claims = verifyAccessToken(match[1]);
  } catch (error) {
    if (error instanceof ApiError && error.statusCode === 500) {
      return next(error);
    }
    return next(unauthorized());
  }

  if (
    !claims
    || typeof claims !== 'object'
    || typeof claims.sub !== 'string'
    || claims.tokenType !== 'access'
  ) {
    return next(unauthorized());
  }

  req.auth = { userId: claims.sub };
  return next();
}
