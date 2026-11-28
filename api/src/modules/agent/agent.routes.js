import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { agentLimiter } from '../../middleware/rateLimit.js';
import { TONES } from './tools/draftIntro.js';
import { agentService } from './agent.service.js';

const runSchema = z.object({
  goal: z.string().trim().min(8, 'Describe what you are building and who you need').max(500),
  projectId: z.string().uuid().optional(),
});

const approveSchema = z.object({
  picks: z.array(z.object({
    role: z.string().min(1).max(50),
    userId: z.string().uuid(),
    message: z.string().trim().min(1).max(1000),
  })).min(1).max(5),
  // Used only when the proposal is not attached to an existing project.
  projectTitle: z.string().trim().min(3).max(100).optional(),
});

const redraftSchema = z.object({ role: z.string().min(1).max(50), userId: z.string().uuid(), tone: z.enum(TONES) });
const weight = z.number().min(0).max(1);
const rescoreSchema = z.object({ weights: z.object({ skill: weight, availability: weight, interest: weight, experience: weight }) });
const idParam = z.object({ id: z.string().uuid() });

export const agentRouter = Router();
agentRouter.use(requireAuth);

agentRouter.post('/run', agentLimiter, validate(runSchema), async (req, res) => {
  res.status(201).json(await agentService.run(req.userId, req.valid.body));
});

agentRouter.get('/proposals', async (req, res) => {
  res.json({ items: await agentService.list(req.userId) });
});

agentRouter.get('/proposals/:id', validate(idParam, 'params'), async (req, res) => {
  res.json(await agentService.get(req.userId, req.valid.params.id));
});

agentRouter.post('/proposals/:id/approve', validate(idParam, 'params'), validate(approveSchema), async (req, res) => {
  res.json(await agentService.approve(req.userId, req.valid.params.id, req.valid.body));
});

agentRouter.post('/proposals/:id/reject', validate(idParam, 'params'), async (req, res) => {
  const proposal = await agentService.reject(req.userId, req.valid.params.id);
  res.json({ id: proposal.id, status: proposal.status });
});

agentRouter.post('/proposals/:id/redraft', agentLimiter, validate(idParam, 'params'), validate(redraftSchema), async (req, res) => {
  res.json(await agentService.redraft(req.userId, req.valid.params.id, req.valid.body));
});

agentRouter.post('/proposals/:id/rescore', validate(idParam, 'params'), validate(rescoreSchema), async (req, res) => {
  const proposal = await agentService.get(req.userId, req.valid.params.id);
  res.json({ roles: agentService.rescore(proposal, req.valid.body.weights) });
});
