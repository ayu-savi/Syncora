import { Router } from 'express';
import { createAuthController } from '../controllers/authController.js';
import { authenticate } from '../middleware/authenticate.js';
import { authRateLimiter } from '../middleware/rateLimiters.js';
import { validate } from '../middleware/validate.js';
import { createAuthService } from '../services/authService.js';
import { loginSchema, registrationSchema } from '../validators/authValidator.js';

const controller = createAuthController(createAuthService());

export const authRoutes = Router();

authRoutes.post('/register', authRateLimiter, validate({ body: registrationSchema }), controller.register);
authRoutes.post('/login', authRateLimiter, validate({ body: loginSchema }), controller.login);
authRoutes.post('/refresh', authRateLimiter, controller.refresh);
authRoutes.post('/logout', controller.logout);
authRoutes.post('/logout-all', authenticate, controller.logoutAll);
authRoutes.get('/me', authenticate, controller.me);
