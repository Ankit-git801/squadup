import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../../middleware/auth.js';
import { validate } from '../../middleware/validate.js';
import { outreachLimiter } from '../../middleware/rateLimit.js';
import { workspacesService } from './workspaces.service.js';

const workspaceParam = z.object({ workspaceId: z.string().uuid() });
const channelParam = z.object({ workspaceId: z.string().uuid(), channelId: z.string().uuid() });
const messageParam = z.object({ workspaceId: z.string().uuid(), channelId: z.string().uuid(), messageId: z.string().uuid() });

const updateWorkspaceSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  description: z.string().trim().max(500).optional(),
});

const createChannelSchema = z.object({
  name: z.string().trim().min(2).max(40),
  description: z.string().trim().max(200).default(''),
});

const updateChannelSchema = z.object({
  name: z.string().trim().min(2).max(40).optional(),
  description: z.string().trim().max(200).optional(),
});

const attachmentSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('link'),
    title: z.string().trim().min(1).max(100),
    url: z.string().trim().url().refine((u) => /^https?:\/\//i.test(u), 'URL must use http:// or https://'),
  }),
  z.object({
    type: z.literal('snippet'),
    title: z.string().trim().min(1).max(100),
    language: z.string().trim().max(30).default('text'),
    code: z.string().min(1).max(4000),
  }),
  z.object({
    type: z.literal('file'),
    filename: z.string().trim().min(1).max(120),
    mimeType: z.string().trim().max(80).default('text/plain'),
    size: z.number().int().min(0).max(50000),
    preview: z.string().max(16000).default(''),
  }),
]);

const sendMessageSchema = z.object({
  body: z.string().trim().min(1).max(2000),
  replyToId: z.string().uuid().nullable().optional(),
  mentions: z.array(z.string().uuid()).max(20).optional(),
  attachments: z.array(attachmentSchema).max(3).optional(),
});

const editMessageSchema = z.object({
  body: z.string().trim().min(1).max(2000),
});

const reactionSchema = z.object({
  emoji: z.string().trim().min(1).max(16),
});

const listMessagesQuery = z.object({
  q: z.string().trim().max(80).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(60),
});

export const workspacesRouter = Router();
workspacesRouter.use(requireAuth);

workspacesRouter.get('/', async (req, res) => {
  res.json({ items: await workspacesService.listMine(req.userId) });
});

workspacesRouter.get('/:workspaceId', validate(workspaceParam, 'params'), async (req, res) => {
  res.json(await workspacesService.getWorkspace(req.valid.params.workspaceId, req.userId));
});

workspacesRouter.patch('/:workspaceId', validate(workspaceParam, 'params'), validate(updateWorkspaceSchema), async (req, res) => {
  res.json(await workspacesService.updateWorkspace(req.valid.params.workspaceId, req.userId, req.valid.body));
});

workspacesRouter.get('/:workspaceId/members', validate(workspaceParam, 'params'), async (req, res) => {
  res.json(await workspacesService.listMembers(req.valid.params.workspaceId, req.userId));
});

workspacesRouter.get('/:workspaceId/channels', validate(workspaceParam, 'params'), async (req, res) => {
  res.json({ items: await workspacesService.listChannels(req.valid.params.workspaceId, req.userId) });
});

workspacesRouter.post('/:workspaceId/channels', validate(workspaceParam, 'params'), validate(createChannelSchema), async (req, res) => {
  res.status(201).json(await workspacesService.createChannel(req.valid.params.workspaceId, req.userId, req.valid.body));
});

workspacesRouter.patch('/:workspaceId/channels/:channelId', validate(channelParam, 'params'), validate(updateChannelSchema), async (req, res) => {
  const { workspaceId, channelId } = req.valid.params;
  res.json(await workspacesService.updateChannel(workspaceId, channelId, req.userId, req.valid.body));
});

workspacesRouter.delete('/:workspaceId/channels/:channelId', validate(channelParam, 'params'), async (req, res) => {
  const { workspaceId, channelId } = req.valid.params;
  await workspacesService.deleteChannel(workspaceId, channelId, req.userId);
  res.status(204).end();
});

workspacesRouter.get('/:workspaceId/channels/:channelId/messages', validate(channelParam, 'params'), validate(listMessagesQuery, 'query'), async (req, res) => {
  const { workspaceId, channelId } = req.valid.params;
  res.json({ items: await workspacesService.listMessages(workspaceId, channelId, req.userId, req.valid.query) });
});

workspacesRouter.post('/:workspaceId/channels/:channelId/messages', outreachLimiter, validate(channelParam, 'params'), validate(sendMessageSchema), async (req, res) => {
  const { workspaceId, channelId } = req.valid.params;
  res.status(201).json(await workspacesService.sendMessage(workspaceId, channelId, req.userId, req.valid.body));
});

workspacesRouter.patch('/:workspaceId/channels/:channelId/messages/:messageId', validate(messageParam, 'params'), validate(editMessageSchema), async (req, res) => {
  const { workspaceId, channelId, messageId } = req.valid.params;
  res.json(await workspacesService.editMessage(workspaceId, channelId, messageId, req.userId, req.valid.body));
});

workspacesRouter.delete('/:workspaceId/channels/:channelId/messages/:messageId', validate(messageParam, 'params'), async (req, res) => {
  const { workspaceId, channelId, messageId } = req.valid.params;
  await workspacesService.deleteMessage(workspaceId, channelId, messageId, req.userId);
  res.status(204).end();
});

workspacesRouter.post('/:workspaceId/channels/:channelId/messages/:messageId/reactions', validate(messageParam, 'params'), validate(reactionSchema), async (req, res) => {
  const { workspaceId, channelId, messageId } = req.valid.params;
  res.json(await workspacesService.toggleReaction(workspaceId, channelId, messageId, req.userId, req.valid.body.emoji));
});

workspacesRouter.post('/:workspaceId/channels/:channelId/read', validate(channelParam, 'params'), async (req, res) => {
  const { workspaceId, channelId } = req.valid.params;
  await workspacesService.markRead(workspaceId, channelId, req.userId);
  res.status(204).end();
});
