import { io } from 'socket.io-client';
import { resolveApiBaseUrl } from './client.js';

export function resolveSocketUrl() {
  const envSocketUrl = typeof import.meta !== 'undefined' ? import.meta.env?.VITE_SOCKET_URL : undefined;
  if (envSocketUrl) {
    return envSocketUrl.replace(/\/+$/, '');
  }
  const apiBase = resolveApiBaseUrl();
  return new URL(apiBase).origin;
}

export function createAuthenticatedSocket(accessToken) {
  const socket = io(resolveSocketUrl(), {
    autoConnect: false,
    auth: { accessToken },
  });

  if (typeof import.meta !== 'undefined' && import.meta.env?.DEV) {
    socket.on('connect', () => {
      console.info('Syncora Socket.IO connection authenticated');
    });
    socket.on('connect_error', (error) => {
      console.warn('Syncora Socket.IO connection failed:', error.message);
    });
  }

  return socket;
}
