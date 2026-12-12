import { verifyAccessToken } from '../../utils/jwt.js';

export function createSocketAuthenticationMiddleware() {
  return (socket, next) => {
    const token = socket.handshake.auth?.accessToken;

    if (!token || typeof token !== 'string') {
      return next(new Error('Authentication required'));
    }

    let claims;
    try {
      claims = verifyAccessToken(token);
    } catch {
      return next(new Error('Invalid or expired access token'));
    }

    if (
      !claims
      || typeof claims !== 'object'
      || typeof claims.sub !== 'string'
      || claims.tokenType !== 'access'
    ) {
      return next(new Error('Invalid access token'));
    }

    socket.data.userId = claims.sub;
    return next();
  };
}
