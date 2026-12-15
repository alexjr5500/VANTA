import { ageEligibility } from './ageEligibility';
import type { Namespace, Socket } from 'socket.io';
import { prisma } from '../prisma';

const namespaces = new Set<Namespace>();
const sessionRoom = (id: string) => 'auth-session:' + id;
const ownerRoom = (id: string) => 'auth-owner:' + id;

export function registerSessionNamespace(namespace: Namespace) {
  namespaces.add(namespace);
}

// Use the Socket.IO adapter so revocation also reaches other API replicas.
// The periodic database check is a fallback if an adapter is unavailable.
export function disconnectRevokedSessions(userId: string, sessionId?: string, exceptCurrentId?: string) {
  for (const namespace of namespaces) {
    try {
      let target = namespace.in(ownerRoom(userId));
      if (sessionId) {
        // The room contains only the session ID established by server authentication.
        target = namespace.in(sessionRoom(sessionId));
      }
      if (exceptCurrentId) target = target.except(sessionRoom(exceptCurrentId));
      target.emit('session:invalid', { reason: 'revoked' });
      target.disconnectSockets(false);
    } catch {
      // DB revocation remains authoritative even during an adapter outage.
    }
  }
}

// Close realtime transports without revoking the read-only HTTP session.
export function disconnectRestrictedSockets(userId: string) {
  for (const namespace of namespaces) {
    try {
      const target = namespace.in(ownerRoom(userId));
      target.emit('session:invalid', { reason: 'restricted' });
      target.disconnectSockets(false);
    } catch { /* Per-packet database authorization remains authoritative. */ }
  }
}

export async function bindSocketSession(socket: Socket, userId: string, sessionId: string, token: string, expiresAt: Date) {
  registerSessionNamespace(socket.nsp);
  await socket.join([ownerRoom(userId), sessionRoom(sessionId)]);
  let stopped = false;
  let deadline = expiresAt.getTime();
  let inFlight: Promise<boolean> | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const invalidate = (reason: 'expired' | 'revoked' | 'restricted') => {
    if (stopped) return;
    stopped = true;
    socket.emit('session:invalid', { reason });
    socket.disconnect(false);
  };
  const check = (): Promise<boolean> => {
    if (stopped) return Promise.resolve(false);
    if (Date.now() >= deadline) { invalidate('expired'); return Promise.resolve(false); }
    if (inFlight) return inFlight;
    inFlight = (async () => {
      try {
        const session = await prisma.session.findUnique({
          where: { token },
          select: { id: true, userId: true, expiresAt: true, deviceAccountParked: true, user: { select: { status: true, dateOfBirth: true } } },
        });
        if (stopped) return false;
        if (!session || session.deviceAccountParked || session.id !== sessionId || session.userId !== userId) { invalidate('revoked'); return false; }
        if (session.user?.status !== 'ACTIVE' || ageEligibility(session.user.dateOfBirth) !== 'adult') { invalidate('restricted'); return false; }
        deadline = Math.min(deadline, session.expiresAt.getTime());
        if (Date.now() >= deadline) { invalidate('expired'); return false; }
        return true;
      } catch {
        // Do not treat an infrastructure outage as credential revocation.
        // Close the transport to allow Socket.IO's backoff to recover.
        if (!stopped) { stopped = true; socket.conn.close(); }
        return false;
      } finally { inFlight = null; }
    })();
    return inFlight;
  };

  // Revalidate idle connections too; no session stays connected indefinitely
  // after an expired/revoked credential or account restriction.
  const schedule = () => {
    if (stopped) return;
    timer = setTimeout(async () => { if (await check()) schedule(); }, Math.max(0, Math.min(deadline - Date.now(), 25000 + Math.floor(Math.random() * 5000))));
    timer.unref?.();
  };
  socket.use((packet, next) => {
    // Recheck every inbound event, including typing, receipts and joins.
    void check().then(valid => {
      if (valid) next();
      else next(new Error('Session unavailable'));
    });
  });
  socket.once('disconnect', () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  });
  schedule();
}
