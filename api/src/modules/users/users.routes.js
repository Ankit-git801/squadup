import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { pageQuery, paged } from '../../lib/pagination.js';
import { githubUrlSchema, linkedinUrlSchema } from '../../lib/socialUrls.js';
import { usersService } from './users.service.js';

const DOMAINS = ['fintech', 'healthtech', 'edtech', 'ai', 'climate', 'gaming', 'social', 'ecommerce', 'general'];

const profileSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  headline: z.string().trim().max(120).optional(),
  bio: z.string().trim().max(600).optional(),
  githubUrl: githubUrlSchema.optional(),
  linkedinUrl: linkedinUrlSchema.optional(),
  interests: z.array(z.enum(DOMAINS)).max(9).optional(),
  experienceLevel: z.number().int().min(1).max(5).optional(),
  skills: z.array(z.object({ name: z.string().min(1).max(40), level: z.number().int().min(1).max(5).default(3) })).max(20).optional(),
  availability: z.array(z.object({ day: z.number().int().min(0).max(6), slot: z.number().int().min(0).max(2) })).max(21).optional(),
});

const searchSchema = z.object({
  q: z.string().trim().max(60).optional(),
  skill: z.string().trim().max(40).optional(),
  ...pageQuery,
});

const tokenSchema = z.object({ token: z.string().min(10).max(200) });
const idParam = z.object({ id: z.string().uuid() });

export const usersRouter = Router();
usersRouter.use(requireAuth);

usersRouter.get('/me', async (req, res) => {
  res.json(await usersService.getSelf(req.userId));
});

usersRouter.put('/me', validate(profileSchema), async (req, res) => {
  res.json(await usersService.updateProfile(req.userId, req.valid.body));
});

usersRouter.post('/me/device-token', validate(tokenSchema), async (req, res) => {
  await usersService.saveDeviceToken(req.userId, req.valid.body.token);
  res.status(204).end();
});

usersRouter.delete('/me/device-token', validate(tokenSchema), async (req, res) => {
  await usersService.deleteDeviceToken(req.userId, req.valid.body.token);
  res.status(204).end();
});

usersRouter.get('/skills', async (_req, res) => {
  res.json({ items: await usersService.listSkills() });
});

usersRouter.get('/meta', (_req, res) => {
  res.json({ domains: DOMAINS });
});

usersRouter.get('/users', validate(searchSchema, 'query'), async (req, res) => {
  const query = req.valid.query;
  res.json(paged(await usersService.search(query), query));
});

usersRouter.get('/users/:id', validate(idParam, 'params'), async (req, res) => {
  res.json(await usersService.getPublic(req.valid.params.id));
});

export { DOMAINS };
