import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { outreachLimiter } from '../../middleware/rateLimit.js';
import { badRequest, notFound, unauthorized } from '../../lib/errors.js';
import { usersRepo } from '../users/users.repo.js';
import { notificationsRepo } from '../notifications/notifications.repo.js';
import { deliverPush } from '../notifications/push.js';
import { messagesRepo } from './messages.repo.js';

const listSchema = z.object({ box: z.enum(['inbox', 'sent']).default('inbox') });
const sendSchema = z.object({ toId: z.string().uuid(), body: z.string().trim().min(1).max(1000) });

export const messagesRouter = Router();
messagesRouter.use(requireAuth);

messagesRouter.get('/', validate(listSchema, 'query'), async (req, res) => {
  res.json({ items: await messagesRepo.list(req.userId, req.valid.query.box) });
});

messagesRouter.post('/', outreachLimiter, validate(sendSchema), async (req, res) => {
  const { toId, body } = req.valid.body;
  if (toId === req.userId) throw badRequest('You cannot message yourself');
  const [sender, recipient] = await Promise.all([usersRepo.findById(req.userId), usersRepo.findById(toId)]);
  if (!sender) throw unauthorized('This account no longer exists, sign in again');
  if (!recipient) throw notFound('Recipient');
  const id = await messagesRepo.create({ fromId: req.userId, toId, body });
  const note = await notificationsRepo.create({
    userId: toId, type: 'message', title: `Message from ${sender.name}`, body: body.slice(0, 120), data: { messageId: id },
  });
  await deliverPush([note]);
  res.status(201).json({ id });
});
