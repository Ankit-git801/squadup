import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { teamsService } from './teams.service.js';

const joinSchema = z.object({ code: z.string().trim().min(6).max(12).regex(/^[A-Za-z0-9]+$/) });
const teamParam = z.object({ teamId: z.string().uuid() });
const memberParam = z.object({ teamId: z.string().uuid(), userId: z.string().uuid() });
const decisionSchema = z.object({ approve: z.boolean() });
const responseSchema = z.object({ accept: z.boolean() });

export const teamsRouter = Router();
teamsRouter.use(requireAuth);

teamsRouter.get('/mine', async (req, res) => {
  res.json({ items: await teamsService.listMine(req.userId) });
});

teamsRouter.post('/join', validate(joinSchema), async (req, res) => {
  res.json(await teamsService.joinByCode(req.userId, req.valid.body.code));
});

teamsRouter.post('/:teamId/members/:userId/decision', validate(memberParam, 'params'), validate(decisionSchema), async (req, res) => {
  const { teamId, userId } = req.valid.params;
  await teamsService.decideRequest(req.userId, teamId, userId, req.valid.body.approve);
  res.status(204).end();
});

teamsRouter.post('/:teamId/invite/respond', validate(teamParam, 'params'), validate(responseSchema), async (req, res) => {
  await teamsService.respondToInvite(req.userId, req.valid.params.teamId, req.valid.body.accept);
  res.status(204).end();
});

teamsRouter.post('/:teamId/leave', validate(teamParam, 'params'), async (req, res) => {
  await teamsService.leaveTeam(req.userId, req.valid.params.teamId);
  res.status(204).end();
});

teamsRouter.delete('/:teamId/members/:userId', validate(memberParam, 'params'), async (req, res) => {
  const { teamId, userId } = req.valid.params;
  await teamsService.removeMember(req.userId, teamId, userId);
  res.status(204).end();
});
