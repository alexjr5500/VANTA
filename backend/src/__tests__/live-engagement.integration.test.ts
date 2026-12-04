/** Disposable-only integration: real Socket.IO servers, Redis adapter,
 * PostgreSQL membership, gift balances and ledgers. No media or external payments. */
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import type { AddressInfo } from 'node:net';
import jwt from 'jsonwebtoken';
import { Server } from 'socket.io';
import { io as connect, type Socket } from 'socket.io-client';
import { PrismaClient } from '@prisma/client';

jest.mock('../services/notification.service', () => ({ notificationService: { createNotification: jest.fn().mockResolvedValue({}) } }));
jest.mock('../services/livekit.service', () => ({ liveKitService: {} }));
jest.mock('../services/creator.service', () => ({ getReceivedGiftMetrics: jest.fn(), hostedLiveWhere: jest.fn() }));
jest.mock('../services/monitoring.service', () => ({ dbPerformanceTracker: { trackQuery: jest.fn() } }));
jest.mock('../services/wallet.service', () => ({
  walletService: { ensureWallet: (userId: string) => require('../prisma').prisma.wallet.findUniqueOrThrow({ where: { userId } }) },
}));
jest.mock('../services', () => ({
  liveService: new (require('../services/live.service').LiveService)(),
  giftService: new (require('../services/gift.service').GiftService)(),
}));

const dbUrl = process.env.VANTA_CI_LIVE_DATABASE_URL;
const redisUrl = process.env.VANTA_CI_REDIS_URL;
const suite = dbUrl && redisUrl ? describe : describe.skip;
suite('live engagement over two Redis-connected servers and disposable PostgreSQL', () => {
  const prefix = randomUUID().replace(/-/g, '');
  const hostId = 'host-' + prefix, viewerId = 'viewer-' + prefix, otherId = 'other-' + prefix;
  const streamId = 'stream-' + prefix, giftId = 'gift-' + prefix;
  const secret = 'synthetic-live-engagement-ci-secret';
  const servers: Server[] = [], adapters: any[] = [], clients: Socket[] = [], bases: string[] = [];
  let db: PrismaClient;
  let appDb: PrismaClient;
  let host: Socket, viewer: Socket, second: Socket, other: Socket;
  const previousSecret = process.env.JWT_SECRET;
  const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
  async function until(check: () => Promise<boolean> | boolean, description: string) {
    for (let attempt = 0; attempt < 100; attempt++) { if (await check()) return; await pause(80); }
    throw new Error('Timed out: ' + description);
  }
  function next(socket: Socket, event: string): Promise<any> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { socket.off(event, listener); reject(new Error('Missing ' + event)); }, 10000);
      const listener = (value: any) => { clearTimeout(timer); resolve(value); };
      socket.once(event, listener);
    });
  }
  async function addServer() {
    const http = createServer();
    const server = new Server(http, { transports: ['websocket'] });
    servers.push(server);
    const { RealtimeRedisAdapter } = require('../services/realtime-redis-adapter');
    const adapter = new RealtimeRedisAdapter({ url: redisUrl, channelPrefix: 'vanta:ci-' + prefix + ':socket', transport: 'websocket' });
    adapters.push(adapter);
    await adapter.start(server);
    // Main application normally joins this room during authenticated connection.
    server.on('connection', socket => { void socket.join('user_' + socket.data.userId); });
    require('../sockets/live.socket').handleLiveSocket(server, () => undefined);
    await new Promise<void>(resolve => http.listen(0, '127.0.0.1', resolve));
    bases.push('http://127.0.0.1:' + (http.address() as AddressInfo).port);
  }
  async function client(index: number, userId: string) {
    const socket = connect(bases[index], { autoConnect: false, reconnection: false, transports: ['websocket'], auth: { token: jwt.sign({ userId }, secret, { expiresIn: '5m' }) } });
    clients.push(socket);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Socket connection deadline')), 5000);
      socket.once('connect', () => { clearTimeout(timer); resolve(); });
      socket.once('connect_error', error => { clearTimeout(timer); reject(error); });
      socket.connect();
    });
    return socket;
  }
  async function join(socket: Socket) {
    const roster = next(socket, 'viewers_list');
    socket.emit('join_stream', streamId);
    await roster;
  }
  const stream = () => db.liveStream.findUniqueOrThrow({ where: { id: streamId } });
  const wallet = (userId: string) => db.wallet.findUniqueOrThrow({ where: { userId } });
  beforeAll(async () => {
    // Refuse accidental execution on non-disposable endpoints.
    const parsed = new URL(dbUrl!);
    if (parsed.hostname !== '127.0.0.1' || parsed.pathname !== '/vanta_live_ci' || new URL(redisUrl!).hostname !== '127.0.0.1' || process.env.DATABASE_URL !== dbUrl) throw new Error('Disposable live CI endpoints required');
    process.env.JWT_SECRET = secret;
    db = new PrismaClient({ datasources: { db: { url: dbUrl! } } });
    appDb = require('../prisma').prisma;
    await db.user.createMany({ data: [hostId, viewerId, otherId].map(id => ({ id, username: id, dateOfBirth: new Date('1990-01-01') })) });
    await db.wallet.createMany({ data: [{ userId: hostId, coinBalance: 0 }, { userId: viewerId, coinBalance: 100 }] });
    await db.liveStream.create({ data: { id: streamId, hostId, title: 'Synthetic engagement test', lastHostHeartbeat: new Date() } });
    await db.gift.create({ data: { id: giftId, slug: giftId, name: 'Synthetic rose', price: 10 } });
    await addServer(); await addServer();
    require('../services/social-events.service').setSocialEventsIO(servers[0]);
    host = await client(0, hostId);
    const ready = next(host, 'host_chat_history');
    host.emit('host_room', streamId);
    await ready;
  }, 30000);
  afterAll(async () => {
    for (const socket of clients) socket.disconnect();
    if (db) await until(async () => (await db.streamViewer.count({ where: { streamId } })) === 0, 'viewer cleanup').catch(() => undefined);
    await Promise.all(servers.map(server => new Promise<void>(resolve => { void server.close(() => resolve()); })));
    adapters.forEach(adapter => adapter.close());
    if (servers.length) require('../services/social-events.service').setSocialEventsIO(null);
    if (appDb) await appDb.$disconnect();
    if (db) await db.$disconnect();
    if (previousSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = previousSecret;
  }, 25000);
  it('keeps one membership per account through concurrent joins, leave and reconnect on distinct servers', async () => {
    viewer = await client(0, viewerId);
    second = await client(1, viewerId);
    other = await client(1, otherId);
    await Promise.all([join(viewer), join(second), join(other)]);
    expect(await stream()).toMatchObject({ viewerCount: 2, peakViewers: 2, totalViewers: 2 });
    viewer.disconnect();
    await until(async () => !(await servers[0].in('stream_' + streamId).fetchSockets()).some(s => s.id === viewer.id), 'first socket gone');
    await pause(200);
    expect((await stream()).viewerCount).toBe(2);
    viewer = await client(0, viewerId);
    await join(viewer);
    second.disconnect();
    await pause(200);
    expect((await stream()).viewerCount).toBe(2);
    other.disconnect();
    await until(async () => (await stream()).viewerCount === 1, 'other viewer left');
    expect(await db.streamViewer.count({ where: { streamId } })).toBe(1);
  }, 25000);
  it('acknowledges a persisted comment once, rejects invalid comments and recovers', async () => {
    const remote = await client(1, otherId);
    await join(remote);
    const received: any[] = [];
    host.on('new_comment', message => received.push(message));
    const delivery = next(remote, 'new_comment');
    expect(await viewer.timeout(5000).emitWithAck('send_comment', { streamId, comment: 'hello' })).toEqual({ ok: true });
    expect(await delivery).toMatchObject({ streamId, message: { message: 'hello' } });
    await until(() => received.length === 1, 'host delivery');
    expect(await viewer.timeout(5000).emitWithAck('send_comment', { streamId, comment: '   ' })).toMatchObject({ ok: false });
    expect(await viewer.timeout(5000).emitWithAck('send_comment', { streamId, comment: 'recovered' })).toEqual({ ok: true });
    await until(() => received.length === 2, 'recovery delivery');
    await pause(150);
    expect(received.map(x => x.message.message)).toEqual(['hello', 'recovered']);
    expect(await db.liveChatMessage.count({ where: { streamId } })).toBe(2);
    remote.disconnect();
  }, 20000);
  it('broadcasts a single reaction without sender echo and a single share event', async () => {
    const hostReactions: any[] = [], senderReactions: any[] = [], shares: any[] = [];
    host.on('reaction', x => hostReactions.push(x));
    viewer.on('reaction', x => senderReactions.push(x));
    host.on('live_event', x => { if (x.type === 'shared') shares.push(x); });
    viewer.emit('reaction', { streamId, emoji: '❤️' });
    await until(() => hostReactions.length === 1, 'reaction');
    viewer.emit('live_share', { streamId });
    await until(() => shares.length === 1, 'share');
    await pause(150);
    expect(hostReactions).toHaveLength(1);
    expect(senderReactions).toHaveLength(0);
    expect(shares).toHaveLength(1);
    expect((await stream()).likes).toBe(1);
  }, 15000);
  it('charges and credits a real synthetic wallet transaction once even on replay', async () => {
    const gifts: any[] = [];
    host.on('gift_received', x => gifts.push(x));
    const requestId = 'ci_' + prefix;
    const request = { streamId, giftId, quantity: 1, expectedPrice: 10, requestId };
    const confirmation = next(viewer, 'gift_sent');
    viewer.emit('send_gift', request);
    const first = await confirmation;
    expect(first).toMatchObject({ remainingBalance: 90, amount: 10 });
    await until(() => gifts.length === 1, 'gift delivery');
    const replay = next(viewer, 'gift_sent');
    viewer.emit('send_gift', request);
    expect(await replay).toMatchObject({ replayed: true, remainingBalance: 90, transaction: { id: first.transaction.id } });
    await pause(200);
    expect(gifts).toHaveLength(1);
    expect((await wallet(viewerId)).coinBalance).toBe(90);
    expect(await wallet(hostId)).toMatchObject({ coinBalance: 7, earningsBalance: 0.06, totalGiftsReceived: 1 });
    expect(await db.giftTransaction.count({ where: { requestId } })).toBe(1);
    expect(await db.walletTransaction.findMany({ where: { reference: first.transaction.id }, select: { type: true, amount: true } })).toEqual(expect.arrayContaining([{ type: 'GIFT_SENT', amount: 10 }, { type: 'GIFT_RECEIVED', amount: 7 }, { type: 'CREATOR_EARNING', amount: 0.06 }]));
    expect(await db.liveGiftEvent.count({ where: { streamId } })).toBe(1);
    expect((await stream()).gifts).toBe(10);
  }, 20000);

  it('measures a bounded concurrent audience across both replicas and returns to baseline', async () => {
    await until(async () => (await stream()).viewerCount === 1, 'baseline audience');
    const ids = Array.from({ length: 24 }, (_, i) => 'load-' + prefix + '-' + i);
    await db.user.createMany({ data: ids.map(id => ({ id, username: id, dateOfBirth: new Date('1990-01-01') })) });
    const audience: Socket[] = [];
    try {
      const batchStarted = performance.now();
      const joined = await Promise.all(ids.map(async (id, i) => {
        const started = performance.now();
        const s = await client(i % 2, id);
        audience.push(s);
        await join(s);
        return performance.now() - started;
      }));
      const totalJoinMs = performance.now() - batchStarted;
      expect(await stream()).toMatchObject({ viewerCount: 25 });
      expect(await db.streamViewer.count({ where: { streamId } })).toBe(25);
      const duplicates = await Promise.all(ids.slice(0, 4).map(async (id, i) => {
        const s = await client(1 - i % 2, id);
        audience.push(s);
        await join(s);
        return s;
      }));
      expect(await stream()).toMatchObject({ viewerCount: 25 });
      duplicates.forEach(s => s.disconnect());
      await until(async () => {
        const peers = await servers[0].in('stream_' + streamId).fetchSockets();
        return peers.filter(s => ids.includes(s.data.userId)).length === ids.length;
      }, 'duplicate connections released');
      expect(await stream()).toMatchObject({ viewerCount: 25 });
      const sorted = [...joined].sort((a, b) => a - b);
      const percentile = (q: number) => Math.round(sorted[Math.ceil(sorted.length * q) - 1]);
      console.info('LIVE_AUDIENCE_PERF ' + JSON.stringify({ accounts: ids.length, replicaCount: 2, duplicateConnections: duplicates.length, totalJoinMs: Math.round(totalJoinMs), p50JoinMs: percentile(0.5), p95JoinMs: percentile(0.95), maxJoinMs: percentile(1) }));
    } finally {
      const started = performance.now();
      audience.forEach(s => s.disconnect());
      await until(async () => (await stream()).viewerCount === 1 && await db.streamViewer.count({ where: { streamId } }) === 1, 'audience returned to baseline');
      console.info('LIVE_AUDIENCE_CLEANUP ' + JSON.stringify({ remainingViewers: 1, cleanupMs: Math.round(performance.now() - started) }));
    }
  }, 45000);
});
