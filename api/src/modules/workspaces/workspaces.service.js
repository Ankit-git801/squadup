import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { emitToWorkspace, onlineUserIdsFor } from '../../realtime/socket.js';
import { workspacesRepo } from './workspaces.repo.js';

export function normalizeChannelName(raw) {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^#+/, '')
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

async function requireMember(workspaceId, userId) {
  const membership = await workspacesRepo.getMembership(workspaceId, userId);
  if (!membership) throw notFound('Workspace');
  if (!membership.isActive) throw forbidden('You are not an active member of this workspace');
  return membership;
}

async function requireLeader(workspaceId, userId) {
  const membership = await requireMember(workspaceId, userId);
  if (!membership.isLeader) throw forbidden('Only the team leader can manage this workspace');
  return membership;
}

export const workspacesService = {
  async listMine(userId) {
    const workspaces = await workspacesRepo.listForUser(userId);
    const enriched = await Promise.all(
      workspaces.map(async (w) => ({
        ...w,
        channels: await workspacesRepo.listChannels(w.id, userId),
      })),
    );
    return enriched;
  },

  async getWorkspace(workspaceId, userId) {
    const membership = await requireMember(workspaceId, userId);
    const [channels, members] = await Promise.all([
      workspacesRepo.listChannels(workspaceId, userId),
      workspacesRepo.listMembers(workspaceId),
    ]);
    return {
      id: membership.workspaceId,
      teamId: membership.teamId,
      projectId: membership.projectId,
      name: membership.workspaceName,
      description: membership.workspaceDescription,
      projectTitle: membership.projectTitle,
      domain: membership.domain,
      isLeader: membership.isLeader,
      role: membership.role,
      channels,
      members,
      onlineUserIds: onlineUserIdsFor(workspaceId),
    };
  },

  async updateWorkspace(workspaceId, userId, patch) {
    await requireLeader(workspaceId, userId);
    const updated = await workspacesRepo.updateWorkspace(workspaceId, patch);
    emitToWorkspace(workspaceId, 'workspace:updated', { workspaceId, name: updated.name, description: updated.description });
    return updated;
  },

  async listMembers(workspaceId, userId) {
    await requireMember(workspaceId, userId);
    return {
      members: await workspacesRepo.listMembers(workspaceId),
      onlineUserIds: onlineUserIdsFor(workspaceId),
    };
  },

  async listChannels(workspaceId, userId) {
    await requireMember(workspaceId, userId);
    return workspacesRepo.listChannels(workspaceId, userId);
  },

  async createChannel(workspaceId, userId, { name, description }) {
    await requireLeader(workspaceId, userId);
    const slug = normalizeChannelName(name);
    if (slug.length < 2 || slug.length > 32) {
      throw badRequest('Channel name must be 2 to 32 letters, numbers, or hyphens');
    }
    try {
      const channel = await workspacesRepo.createChannel({ workspaceId, name: slug, description, createdBy: userId });
      emitToWorkspace(workspaceId, 'channel:created', { workspaceId, channel });
      return channel;
    } catch (err) {
      if (err?.code === '23505') throw conflict(`Channel #${slug} already exists in this workspace`);
      throw err;
    }
  },

  async updateChannel(workspaceId, channelId, userId, { name, description }) {
    await requireLeader(workspaceId, userId);
    const existing = await workspacesRepo.findChannel(workspaceId, channelId);
    if (!existing) throw notFound('Channel');
    let slug;
    if (name !== undefined) {
      slug = normalizeChannelName(name);
      if (slug.length < 2 || slug.length > 32) {
        throw badRequest('Channel name must be 2 to 32 letters, numbers, or hyphens');
      }
      if (existing.name === 'general' && slug !== 'general') {
        throw badRequest('The #general channel cannot be renamed');
      }
    }
    try {
      const updated = await workspacesRepo.updateChannel(workspaceId, channelId, { name: slug, description });
      emitToWorkspace(workspaceId, 'channel:updated', { workspaceId, channel: updated });
      return updated;
    } catch (err) {
      if (err?.code === '23505') throw conflict(`Channel #${slug} already exists in this workspace`);
      throw err;
    }
  },

  async deleteChannel(workspaceId, channelId, userId) {
    await requireLeader(workspaceId, userId);
    const existing = await workspacesRepo.findChannel(workspaceId, channelId);
    if (!existing) throw notFound('Channel');
    if (existing.name === 'general') throw badRequest('The #general channel cannot be deleted');
    await workspacesRepo.deleteChannel(workspaceId, channelId);
    emitToWorkspace(workspaceId, 'channel:deleted', { workspaceId, channelId });
  },

  async listMessages(workspaceId, channelId, userId, { q, limit } = {}) {
    await requireMember(workspaceId, userId);
    const channel = await workspacesRepo.findChannel(workspaceId, channelId);
    if (!channel) throw notFound('Channel');
    const items = await workspacesRepo.listMessages(channelId, { q, limit });
    if (!q) await workspacesRepo.markChannelRead(channelId, userId);
    return items;
  },

  async sendMessage(workspaceId, channelId, userId, { body, replyToId = null, mentions = [], attachments = [] }) {
    const membership = await requireMember(workspaceId, userId);
    const channel = await workspacesRepo.findChannel(workspaceId, channelId);
    if (!channel) throw notFound('Channel');
    if (channel.name === 'announcements' && !membership.isLeader) {
      throw forbidden('Only the team leader can post in #announcements');
    }
    if (replyToId) {
      // Strictly verify the replied-to message belongs to THIS channel (prevents cross-workspace leaks).
      const target = await workspacesRepo.findMessage(replyToId, channelId);
      if (!target) throw badRequest('Reply target does not belong to this channel');
    }
    // Only allow mentions of active members of this workspace.
    const memberIds = await workspacesRepo.activeMemberIds(workspaceId);
    const validMentions = [...new Set(mentions.filter((id) => memberIds.has(id)))];

    const message = await workspacesRepo.createMessage({
      channelId,
      senderId: userId,
      replyToId,
      body,
      mentions: validMentions,
      attachments,
    });
    await workspacesRepo.markChannelRead(channelId, userId);
    emitToWorkspace(workspaceId, 'channel:message', { workspaceId, channelId, message });
    return message;
  },

  async editMessage(workspaceId, channelId, messageId, userId, { body }) {
    await requireMember(workspaceId, userId);
    const channel = await workspacesRepo.findChannel(workspaceId, channelId);
    if (!channel) throw notFound('Channel');
    const existing = await workspacesRepo.findMessage(messageId, channelId);
    if (!existing) throw notFound('Message');
    if (existing.senderId !== userId) throw forbidden('You can only edit your own messages');
    if (existing.deletedAt) throw conflict('Deleted messages cannot be edited');
    const updated = await workspacesRepo.updateMessage(messageId, channelId, body);
    emitToWorkspace(workspaceId, 'channel:message_updated', { workspaceId, channelId, message: updated });
    return updated;
  },

  async deleteMessage(workspaceId, channelId, messageId, userId) {
    const membership = await requireMember(workspaceId, userId);
    const channel = await workspacesRepo.findChannel(workspaceId, channelId);
    if (!channel) throw notFound('Channel');
    const existing = await workspacesRepo.findMessage(messageId, channelId);
    if (!existing) throw notFound('Message');
    if (existing.senderId !== userId && !membership.isLeader) {
      throw forbidden('Only the sender or team leader can delete this message');
    }
    if (existing.deletedAt) return existing;
    const deleted = await workspacesRepo.softDeleteMessage(messageId, channelId);
    emitToWorkspace(workspaceId, 'channel:message_deleted', {
      workspaceId,
      channelId,
      messageId,
      deletedAt: deleted.deletedAt,
    });
    return deleted;
  },

  async toggleReaction(workspaceId, channelId, messageId, userId, emoji) {
    await requireMember(workspaceId, userId);
    const channel = await workspacesRepo.findChannel(workspaceId, channelId);
    if (!channel) throw notFound('Channel');
    const existing = await workspacesRepo.findMessage(messageId, channelId);
    if (!existing) throw notFound('Message');
    if (existing.deletedAt) throw conflict('Cannot react to a deleted message');

    const current = { ...(existing.reactions || {}) };
    const list = Array.isArray(current[emoji]) ? [...current[emoji]] : [];
    const idx = list.indexOf(userId);
    if (idx >= 0) list.splice(idx, 1);
    else list.push(userId);
    if (list.length) current[emoji] = list;
    else delete current[emoji];

    await workspacesRepo.setReactions(messageId, channelId, current);
    emitToWorkspace(workspaceId, 'channel:reaction', { workspaceId, channelId, messageId, reactions: current });
    return { messageId, reactions: current };
  },

  async markRead(workspaceId, channelId, userId) {
    await requireMember(workspaceId, userId);
    const channel = await workspacesRepo.findChannel(workspaceId, channelId);
    if (!channel) throw notFound('Channel');
    await workspacesRepo.markChannelRead(channelId, userId);
  },
};
