import { io, Socket, ManagerOptions, SocketOptions } from 'socket.io-client';
import { SOCKET_BASE_URL } from './api';
import { isSuspendedSession } from './suspensionActions';

// Socket connection pool for reusing connections
const socketPool = new Map<string, Socket>();
const poolTokens = new Map<string, string | undefined>();
const disposeRetries = new WeakMap<Socket, () => void>();
const notifyExpired = (token?: string) => {
  if (token && typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('vanta-auth-expired', { detail: { token } }));
};

// Event batching configuration
const BATCH_INTERVAL = 100; // ms to batch events
const eventBuffer = new Map<string, Array<{ event: string; data: any }>>();
const batchTimers = new Map<string, NodeJS.Timeout>();
const BATCH_MAX_EVENTS = 50;
const clearConnectionBatches = (connectionId?: string) => {
  if (!connectionId) return;
  for (const key of eventBuffer.keys()) {
    if (!key.startsWith(connectionId + '-')) continue;
    const timer = batchTimers.get(key);
    if (timer) clearTimeout(timer);
    batchTimers.delete(key);
    eventBuffer.delete(key);
  }
};

// Reconnection configuration with exponential backoff
const RECONNECTION_CONFIG: Partial<ManagerOptions & SocketOptions> = {
  reconnection: true,
  reconnectionAttempts: Infinity,
  reconnectionDelay: 1000,        // Start with 1 second
  reconnectionDelayMax: 30000,     // Max 30 seconds
  randomizationFactor: 0.5,       // Add jitter to prevent thundering herd
  timeout: 20000,                  // Connection timeout
  autoConnect: false,
  transports: ['websocket', 'polling'],
  withCredentials: true,
  // Enable compression
  perMessageDeflate: { threshold: 1024 },
};

// Batched event emitter - reduces network traffic
export const emitBatched = (socket: Socket, event: string, data: any) => {
  if (!socket.connected || !socket.id) return;
  const connectionId = socket.id;
  const key = `${connectionId}-${event}`;
  
  if (!eventBuffer.has(key)) {
    eventBuffer.set(key, []);
  }
  
  eventBuffer.get(key)!.push({ event, data });
  
  const flush = () => {
    const timer = batchTimers.get(key);
    if (timer) clearTimeout(timer);
    batchTimers.delete(key);
    const batch = eventBuffer.get(key);
    eventBuffer.delete(key); // always release payloads, including on disconnect
    if (!socket.connected || socket.id !== connectionId || !batch?.length) return;
    if (batch.length === 1) socket.emit(event, batch[0].data);
    else socket.emit(`batch:${event}`, batch.map(b => b.data));
  };
  // Fixed maximum wait, not a trailing debounce that can grow indefinitely.
  if (eventBuffer.get(key)!.length >= BATCH_MAX_EVENTS) flush();
  else if (!batchTimers.has(key)) batchTimers.set(key, setTimeout(flush, BATCH_INTERVAL));
};

// Create optimized socket connection with reconnection management.
// `namespace` selects the Socket.IO namespace/path (e.g. '/calls'). When it is
// omitted the connection uses the DEFAULT namespace, which is where the VANTA
// backend mounts chat + private-call signaling. `poolKey` lets callers get a
// SEPARATE pooled connection even when they share the same namespace path, so
// one consumer (e.g. the Chat page) can never tear down another consumer's
// (e.g. the global call provider's) socket by unmounting.
export const createSocket = (token?: string, namespace?: string, poolKey?: string): Socket => {
  const key = poolKey || namespace || 'default';

  // Reuse existing socket connection from pool
  const existing = socketPool.get(key);
  if (existing && poolTokens.get(key) === token && (existing.connected || existing.active)) {
    return existing;
  }
  if (existing) { disposeRetries.get(existing)?.(); existing.disconnect(); }
  
  const socket: Socket = io(namespace && namespace.startsWith('/') ? SOCKET_BASE_URL + namespace : SOCKET_BASE_URL, {
    ...RECONNECTION_CONFIG,
    auth: {
      token,
    },
  });
  
  // Transport reconnection is owned by Socket.IO. Namespace authentication
  // errors are different: never loop on a rejected credential.
  let retry: ReturnType<typeof setTimeout> | undefined;
  let delay = 1000;
  let invalid = false;
  const cancelRetry = () => { if (retry !== undefined) clearTimeout(retry); retry = undefined; };
  disposeRetries.set(socket, cancelRetry);
  const recover = () => {
    if (retry !== undefined || invalid || socketPool.get(key) !== socket) return;
    retry = setTimeout(() => {
      retry = undefined;
      if (!invalid && socketPool.get(key) === socket && !socket.connected && !socket.active) socket.connect();
    }, delay + Math.floor(Math.random() * 500));
    delay = Math.min(30000, delay * 2);
  };
  let lastConnectionId: string | undefined;
  socket.on('connect', () => { clearConnectionBatches(lastConnectionId); lastConnectionId = socket.id; cancelRetry(); delay = 1000; });
  socket.on('session:invalid', (event: { reason?: string }) => {
    invalid = true; cancelRetry();
    if (event?.reason === 'expired' || event?.reason === 'revoked') notifyExpired(token);
    if (event?.reason === 'restricted' && token && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('vanta-auth-restricted', { detail: { token } }));
    }
  });
  socket.on('connect_error', (error) => {
    if (/^Session expired$|^Session invalid or revoked$|^Invalid token$/i.test(error.message)) {
      invalid = true; cancelRetry(); notifyExpired(token);
    } else if (error.message === 'Session invalid or account restricted') {
      invalid = true; cancelRetry();
      if (token && typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('vanta-auth-restricted', { detail: { token } }));
    } else if (error.message === 'Authentication temporarily unavailable' && !socket.active) {
      recover();
    }
  });
  socket.on('disconnect', (reason) => {
    clearConnectionBatches(lastConnectionId);
    lastConnectionId = undefined;
    if (reason === 'io client disconnect' || invalid) {
      cancelRetry();
      if (socketPool.get(key) === socket) { socketPool.delete(key); poolTokens.delete(key); }
    }
  });
  // Explicit component cleanup also cancels a pending namespace retry even
  // when the socket is currently disconnected and emits no disconnect event.
  const disconnect = socket.disconnect.bind(socket);
  socket.disconnect = () => {
    clearConnectionBatches(lastConnectionId);
    invalid = true;
    cancelRetry();
    if (socketPool.get(key) === socket) { socketPool.delete(key); poolTokens.delete(key); }
    return disconnect();
  };
  const connect = socket.connect.bind(socket);
  socket.connect = () => isSuspendedSession(token) ? socket : connect();
  socket.open = socket.connect;
  socketPool.set(key, socket);
  poolTokens.set(key, token);

  return socket;
};

// Disconnect and cleanup all sockets
export const disconnectAllSockets = () => {
  for (const [key, socket] of socketPool) {
    disposeRetries.get(socket)?.();
    socket.disconnect();
    socketPool.delete(key);
  }
  poolTokens.clear();
  // Clear event buffers
  for (const [key, timer] of batchTimers) {
    clearTimeout(timer);
  }
  eventBuffer.clear();
  batchTimers.clear();
};

// Get socket health stats
export const getSocketStats = () => {
  const stats: Record<string, any> = {};
  for (const [key, socket] of socketPool) {
    stats[key] = {
      connected: socket.connected,
      disconnected: socket.disconnected,
      id: socket.id,
      transport: socket.io.engine?.transport?.name || 'unknown',
      reconnectionAttempts: socket.io?.reconnectionAttempts?.() || 0,
      bufferedAmount: (socket as any).bufferedAmount || 0,
    };
  }
  return stats;
};

export type { Socket } from 'socket.io-client';