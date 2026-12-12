import jwt from 'jsonwebtoken';
import {
  ACCESS_TOKEN_LIFETIME_SECONDS,
  getAccessTokenSecret,
} from '../config/auth.js';

const JWT_ISSUER = 'syncora-api';
const JWT_AUDIENCE = 'syncora-client';

export function createAccessToken(userId) {
  return jwt.sign(
    { tokenType: 'access' },
    getAccessTokenSecret(),
    {
      algorithm: 'HS256',
      audience: JWT_AUDIENCE,
      expiresIn: ACCESS_TOKEN_LIFETIME_SECONDS,
      issuer: JWT_ISSUER,
      subject: String(userId),
    },
  );
}

export function verifyAccessToken(token) {
  return jwt.verify(token, getAccessTokenSecret(), {
    algorithms: ['HS256'],
    audience: JWT_AUDIENCE,
    issuer: JWT_ISSUER,
  });
}
