import { Router } from 'express';
import { createAuthController } from '../controllers/authController.js';
import { authenticate } from '../middleware/authenticate.js';
import { validate } from '../middleware/validate.js';
import { createAuthService } from '../services/authService.js';
import { loginSchema, registrationSchema } from '../validators/authValidator.js';

const controller = createAuthController(createAuthService());

export const authRoutes = Router();

authRoutes.post('/register', validate({ body: registrationSchema }), controller.register);
authRoutes.post('/login', validate({ body: loginSchema }), controller.login);
authRoutes.post('/refresh', controller.refresh);
authRoutes.post('/logout', controller.logout);
authRoutes.post('/logout-all', authenticate, controller.logoutAll);
authRoutes.get('/me', authenticate, controller.me);
