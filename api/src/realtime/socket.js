import { Server } from 'socket.io';
import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { logger } from '../lib/logger.js';
import { usersRepo } from '../modules/users/users.repo.js';
import { workspacesRepo } from '../modules/workspaces/workspaces.repo.js';

let io = null;
/** workspaceId -> Map<userId, activeConnectionCount> */
const onlineByWorkspace = new Map();

const workspaceRoom = (workspaceId) => `workspace:${workspaceId}`;
const userRoom = (userId) => `user:${userId}`;

function trackOnline(workspaceId, userId) {
  let counts = onlineByWorkspace.get(workspaceId);
  if (!counts) {
    counts = new Map();
    onlineByWorkspace.set(workspaceId, counts);
  }
  const prev = counts.get(userId) || 0;
  counts.set(userId, prev + 1);
  return prev === 0;
}

function trackOffline(workspaceId, userId) {
  const counts = onlineByWorkspace.get(workspaceId);
  if (!counts) return false;
  const current = counts.get(userId) || 0;
  if (current <= 1) {
    counts.delete(userId);
    if (counts.size === 0) onlineByWorkspace.delete(workspaceId);
    return current === 1;
  }
  counts.set(userId, current - 1);
  return false;
}

export function onlineUserIdsFor(workspaceId) {
  const counts = onlineByWorkspace.get(workspaceId);
  return counts ? [...counts.keys()] : [];
}

export function emitToWorkspace(workspaceId, event, payload) {
  if (!io) return;
  io.to(workspaceRoom(workspaceId)).emit(event, payload);
}

/** Called when a student is approved or joins via QR/invite so live sockets enter the workspace room immediately. */
export async function grantWorkspaceAccess(userId, workspaceId) {
  if (!io || !workspaceId) return;
  const sockets = await io.in(userRoom(userId)).fetchSockets();
  for (const s of sockets) {
    s.join(workspaceRoom(workspaceId));
    s.data.workspaceIds.add(workspaceId);
    trackOnline(workspaceId, userId);
  }
  if (sockets.length) {
    emitToWorkspace(workspaceId, 'workspace:presence', { workspaceId, onlineUserIds: onlineUserIdsFor(workspaceId) });
  }
  io.to(userRoom(userId)).emit('workspace:granted', { workspaceId });
}

/** Called when a student leaves or is removed: immediately ejects their sockets from the workspace room. */
export async function revokeWorkspaceAccess(userId, workspaceId) {
  if (!io || !workspaceId) return;
  const sockets = await io.in(userRoom(userId)).fetchSockets();
  let changed = false;
  for (const s of sockets) {
    s.leave(workspaceRoom(workspaceId));
    s.data.workspaceIds.delete(workspaceId);
    if (trackOffline(workspaceId, userId)) changed = true;
  }
  if (changed) {
    emitToWorkspace(workspaceId, 'workspace:presence', { workspaceId, onlineUserIds: onlineUserIdsFor(workspaceId) });
  }
  io.to(userRoom(userId)).emit('workspace:revoked', { workspaceId });
}

export function attachSocket(httpServer) {
  onlineByWorkspace.clear();
  io = new Server(httpServer, {
    cors: { origin: config.corsOrigins === '*' ? true : config.corsOrigins },
  });

  io.use(async (socket, next) => {
    try {
      const raw = socket.handshake.auth?.token || socket.handshake.headers?.authorization || '';
      const token = raw.startsWith('Bearer ') ? raw.slice(7) : raw;
      if (!token) return next(new Error('Sign in required'));
      const payload = jwt.verify(token, config.jwt.secret, { algorithms: ['HS256'] });
      const user = await usersRepo.findById(payload.sub);
      if (!user) return next(new Error('Account no longer exists'));
      socket.userId = user.id;
      socket.userName = user.name;
      socket.data.workspaceIds = new Set();
      next();
    } catch {
      next(new Error('Invalid session'));
    }
  });

  io.on('connection', async (socket) => {
    socket.join(userRoom(socket.userId));
    try {
      const workspaceIds = await workspacesRepo.listIdsForUser(socket.userId);
      for (const workspaceId of workspaceIds) {
        socket.join(workspaceRoom(workspaceId));
        socket.data.workspaceIds.add(workspaceId);
        if (trackOnline(workspaceId, socket.userId)) {
          emitToWorkspace(workspaceId, 'workspace:presence', { workspaceId, onlineUserIds: onlineUserIdsFor(workspaceId) });
        }
      }
    } catch (err) {
      logger.error('socket_init_failed', { error: err.message });
    }

    // Explicit room join request: always re-verify active membership in DB before joining.
    socket.on('workspace:join', async ({ workspaceId } = {}, ack) => {
      try {
        if (!workspaceId || typeof workspaceId !== 'string') return ack?.({ ok: false, error: 'Invalid workspaceId' });
        const membership = await workspacesRepo.getMembership(workspaceId, socket.userId);
        if (!membership?.isActive) return ack?.({ ok: false, error: 'Not allowed' });
        socket.join(workspaceRoom(workspaceId));
        if (!socket.data.workspaceIds.has(workspaceId)) {
          socket.data.workspaceIds.add(workspaceId);
          if (trackOnline(workspaceId, socket.userId)) {
            emitToWorkspace(workspaceId, 'workspace:presence', { workspaceId, onlineUserIds: onlineUserIdsFor(workspaceId) });
          }
        }
        ack?.({ ok: true, onlineUserIds: onlineUserIdsFor(workspaceId) });
      } catch {
        ack?.({ ok: false, error: 'Failed to join workspace' });
      }
    });

    socket.on('typing:start', async ({ workspaceId, channelId } = {}) => {
      if (!workspaceId || !channelId) return;
      const membership = await workspacesRepo.getMembership(workspaceId, socket.userId);
      if (!membership?.isActive) return;
      const channel = await workspacesRepo.findChannel(workspaceId, channelId);
      if (!channel) return;
      socket.to(workspaceRoom(workspaceId)).emit('channel:typing', {
        workspaceId,
        channelId,
        userId: socket.userId,
        name: socket.userName,
        isTyping: true,
      });
    });

    socket.on('typing:stop', async ({ workspaceId, channelId } = {}) => {
      if (!workspaceId || !channelId) return;
      if (!socket.data.workspaceIds.has(workspaceId)) return;
      socket.to(workspaceRoom(workspaceId)).emit('channel:typing', {
        workspaceId,
        channelId,
        userId: socket.userId,
        name: socket.userName,
        isTyping: false,
      });
    });

    socket.on('disconnect', () => {
      for (const workspaceId of socket.data.workspaceIds) {
        if (trackOffline(workspaceId, socket.userId)) {
          emitToWorkspace(workspaceId, 'workspace:presence', { workspaceId, onlineUserIds: onlineUserIdsFor(workspaceId) });
        }
      }
    });
  });

  return io;
}

export function closeSocket() {
  onlineByWorkspace.clear();
  if (io) {
    io.close();
    io = null;
  }
}
