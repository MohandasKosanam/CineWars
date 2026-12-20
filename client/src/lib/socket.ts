import { io, type Socket } from 'socket.io-client';
import { API_BASE } from './api';
import { resolveSocketUrl } from './apiConfig';

let socketInstance: Socket | null = null;

export function getSocket(): Socket {
  if (!socketInstance) {
    socketInstance = io(resolveSocketUrl(API_BASE, import.meta.env.PROD), {
      path: '/api/socket.io',
      autoConnect: true,
      // Persistent Node backend supports long-lived WebSockets. Prefer WebSocket and
      // keep polling as an automatic fallback for restrictive networks.
      transports: ['websocket', 'polling'],
      tryAllTransports: true,
      upgrade: true,
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 500,
      reconnectionDelayMax: 5000,
      randomizationFactor: 0.4,
      timeout: 15000,
    });
  }
  return socketInstance;
}

/**
 * Forces an immediate fresh reconnect after Wi-Fi <-> mobile data switch, app resume,
 * screen unlock, or a replaced session. With `force` the old socket is torn down first
 * so a silently dead mobile socket cannot stay stuck in "connected".
 */
export function forceReconnectSocket(force = false): void {
  const s = getSocket();
  if (force) {
    s.disconnect();
    s.connect();
    return;
  }
  if (!s.connected) {
    s.connect();
  }
}

export function disconnectSocket(): void {
  if (socketInstance) {
    socketInstance.disconnect();
    socketInstance = null;
  }
}
