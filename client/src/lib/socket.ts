import { io, type Socket } from 'socket.io-client';

let socketInstance: Socket | null = null;

export function getSocket(): Socket {
  if (!socketInstance) {
    socketInstance = io('/', {
      path: '/api/socket.io',
      autoConnect: true,
      // Polling first connects reliably through mobile carrier NATs & serverless gateways, then upgrades to WS
      transports: ['polling', 'websocket'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 600,
      reconnectionDelayMax: 6000,
      randomizationFactor: 0.4,
      timeout: 10000,
    });
  }
  return socketInstance;
}

/**
 * Forces an immediate reconnect after Wi-Fi <-> mobile data switch or browser resume.
 */
export function forceReconnectSocket(): void {
  const s = getSocket();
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
