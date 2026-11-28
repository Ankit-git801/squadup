import { io, type Socket } from 'socket.io-client';
import { API_BASE } from './api';

export function createWorkspaceSocket(token: string): Socket {
  return io(API_BASE, {
    auth: { token },
    transports: ['websocket', 'polling'],
  });
}
