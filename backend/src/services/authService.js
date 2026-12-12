import { createHash, randomBytes } from 'node:crypto';
import { ApiError } from '../utils/ApiError.js';
import {
  SESSION_LIFETIME_MS,
  getAccessTokenSecret,
} from '../config/auth.js';
import { Session } from '../models/Session.js';
import { User } from '../models/User.js';
import { createAccessToken } from '../utils/jwt.js';
import { hashPassword, verifyPassword } from './passwordService.js';

function hashRefreshToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

function newRefreshToken() {
  return randomBytes(32).toString('base64url');
}

export function safeUser(user) {
  return {
    id: String(user._id),
    name: user.name,
    email: user.email,
    title: user.title || '',
    bio: user.bio || '',
  };
}

function invalidCredentials() {
  return new ApiError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');
}

function invalidRefreshToken() {
  return new ApiError(401, 'AUTH_REQUIRED', 'A valid refresh session is required');
}

function isDuplicateEmail(error) {
  return (error?.code === 11000 && (error?.keyPattern?.email || error?.keyValue?.email)) || (error?.code === 11000 && typeof error?.message === 'string' && error.message.includes('email')) || (typeof error?.message === 'string' && error.message.includes('E11000') && error.message.includes('email'));
}

async function createSession(userId) {
  const refreshToken = newRefreshToken();
  const expiresAt = new Date(Date.now() + SESSION_LIFETIME_MS);
  const session = await Session.create({
    userId,
    refreshTokenHash: hashRefreshToken(refreshToken),
    expiresAt,
  });

  return { session, refreshToken };
}

function authResult(user, session, refreshToken, accessToken) {
  return {
    user: safeUser(user),
    accessToken,
    refreshToken,
    expiresAt: session.expiresAt,
  };
}

export function createAuthService() {
  return {
    async register({ name, email, password }) {
      getAccessTokenSecret();
      const normalizedEmail = email.trim().toLowerCase();

      if (await User.exists({ email: normalizedEmail })) {
        throw new ApiError(409, 'EMAIL_IN_USE', 'An account with this email already exists');
      }

      const user = new User({
        name: name.trim(),
        email: normalizedEmail,
        passwordHash: await hashPassword(password),
      });
      const accessToken = createAccessToken(user._id);

      try {
        await user.save();
      } catch (error) {
        if (isDuplicateEmail(error)) {
          throw new ApiError(409, 'EMAIL_IN_USE', 'An account with this email already exists');
        }
        throw error;
      }

      try {
        const { session, refreshToken } = await createSession(user._id);
        return authResult(user, session, refreshToken, accessToken);
      } catch (error) {
        await User.deleteOne({ _id: user._id });
        throw error;
      }
    },

    async login({ email, password }) {
      getAccessTokenSecret();
      const normalizedEmail = email.trim().toLowerCase();
      const user = await User.findOne({ email: normalizedEmail }).select('+passwordHash');
      const passwordMatches = await verifyPassword(password, user?.passwordHash);

      if (!user || !passwordMatches) {
        throw invalidCredentials();
      }

      const accessToken = createAccessToken(user._id);
      const { session, refreshToken } = await createSession(user._id);
      return authResult(user, session, refreshToken, accessToken);
    },

    async refresh(refreshToken) {
      getAccessTokenSecret();
      if (typeof refreshToken !== 'string' || refreshToken.length === 0) {
        throw invalidRefreshToken();
      }

      const now = new Date();
      const currentHash = hashRefreshToken(refreshToken);
      const session = await Session.findOne({ refreshTokenHash: currentHash })
        .select('+refreshTokenHash');

      if (!session || session.revokedAt || session.expiresAt <= now) {
        throw invalidRefreshToken();
      }

      const user = await User.findById(session.userId);
      if (!user) {
        await Session.updateOne(
          { _id: session._id, refreshTokenHash: currentHash },
          { $set: { revokedAt: now } },
        );
        throw invalidRefreshToken();
      }

      const accessToken = createAccessToken(user._id);
      const nextRefreshToken = newRefreshToken();
      const nextHash = hashRefreshToken(nextRefreshToken);
      const rotatedSession = await Session.findOneAndUpdate(
        {
          _id: session._id,
          refreshTokenHash: currentHash,
          revokedAt: null,
          expiresAt: { $gt: now },
        },
        {
          $set: {
            previousRefreshTokenHash: currentHash,
            refreshTokenHash: nextHash,
            lastUsedAt: now,
          },
        },
        { new: true },
      );

      if (!rotatedSession) {
        throw invalidRefreshToken();
      }

      return authResult(user, rotatedSession, nextRefreshToken, accessToken);
    },

    async logout(refreshToken) {
      if (typeof refreshToken !== 'string' || refreshToken.length === 0) {
        return;
      }

      const tokenHash = hashRefreshToken(refreshToken);
      await Session.updateOne(
        {
          $or: [
            { refreshTokenHash: tokenHash },
            { previousRefreshTokenHash: tokenHash },
          ],
          revokedAt: null,
        },
        { $set: { revokedAt: new Date() } },
      );
    },

    async logoutAll(userId) {
      await Session.updateMany(
        { userId, revokedAt: null },
        { $set: { revokedAt: new Date() } },
      );
    },

    async getUserById(userId) {
      const user = await User.findById(userId);
      return user ? safeUser(user) : null;
    },
  };
}

export { hashRefreshToken };
