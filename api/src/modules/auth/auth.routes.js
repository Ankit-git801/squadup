import { Router } from 'express';
import { z } from 'zod';
import { validate } from '../../middleware/validate.js';
import { authLimiter } from '../../middleware/rateLimit.js';
import { githubUrlSchema, linkedinUrlSchema } from '../../lib/socialUrls.js';
import { authService } from './auth.service.js';

const registerSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().email().max(200),
  password: z.string().min(8).max(72), // bcrypt ignores anything past 72 bytes
  githubUrl: githubUrlSchema.optional(),
  linkedinUrl: linkedinUrlSchema.optional(),
});

const loginSchema = z.object({
  email: z.string().trim().email().max(200),
  password: z.string().min(1).max(72),
});

export const authRouter = Router();
authRouter.use(authLimiter);

authRouter.post('/register', validate(registerSchema), async (req, res) => {
  res.status(201).json(await authService.register(req.valid.body));
});

authRouter.post('/login', validate(loginSchema), async (req, res) => {
  res.json(await authService.login(req.valid.body));
});
