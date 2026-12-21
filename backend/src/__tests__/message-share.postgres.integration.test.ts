import express from 'express';
import type { Server } from 'node:http';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Pool } from 'pg';
import { PrismaClient } from '@prisma/client';

let mockDb: PrismaClient;
jest.mock('../prisma', () => ({ get prisma() { return mockDb; } }));
// Keep the actual chat, upload, collection and Story services. Substitute
// external notifications, sockets and unused image optimization only; the test uses synthetic identities.
jest.mock('../services/notification.service', () => ({ notificationService: { createNotification: jest.fn(async () => undefined) } }));
jest.mock('../services/image-optimizer.service', () => ({ imageOptimizer: {} }));
jest.mock('../services/content-view.service', () => ({ contentViewService: {} }));
jest.mock('../sockets/chat.socket', () => ({ broadcastMessageEvent: jest.fn(async () => undefined) }));
jest.mock('../services', () => ({ get chatService() { return require('../services/chat.service').chatService; } }));

const databaseUrl = process.env.VANTA_MESSAGE_SHARE_CI_DATABASE_URL;
const suite = databaseUrl ? describe : describe.skip;
suite('Phase 2 message sharing with PostgreSQL and local media', () => {
  let admin: Pool | undefined, scoped: Pool | undefined, schema: string, root: string;
  let server: Server | undefined, base: string;
  let chat: typeof import('../services/chat.service').chatService;
  let uploads: typeof import('../services/upload.service').uploadService;
  let sharing: typeof import('../services/message-share.service');
  let story: import('../services/story.service').StoryService;
  const keys = ['UPLOAD_STORAGE_DIR', 'UPLOAD_PUBLIC_BASE_URL', 'JWT_SECRET', 'CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET', 'VANTA_DURABLE_QUEUE_MEDIA_STORAGE', 'VANTA_DURABLE_QUEUE_MEDIA_PRODUCER'] as const;
  const prior = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  const owner = 'source-owner', viewer = 'forwarder', peer = 'contact', outsider = 'outsider';
  const source = 'public-news', group = 'project-group', direct = 'contact-dm', channel = 'editor-channel', locked = 'locked-channel';
  // Small, synthetic PNG. No user media or provider credentials are needed.
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9l8AAAAASUVORK5CYII=', 'base64');

  beforeAll(async () => {
    const url = new URL(databaseUrl!);
    if (!['127.0.0.1', 'localhost'].includes(url.hostname) || url.pathname !== '/vanta_queue_test') {
      throw new Error('Message sharing QA requires the disposable local CI database');
    }
    schema = 'message_share_' + randomUUID().replace(/-/g, '');
    admin = new Pool({ connectionString: databaseUrl, max: 1 });
    await admin.query('CREATE SCHEMA "' + schema + '"');
    url.searchParams.set('schema', schema);
    // Materialize current production models solely inside the random schema;
    // then restore the two pre-Phase-2 tables and apply the actual migration.
    execFileSync(process.execPath, [
      resolve(__dirname, '../../node_modules/prisma/build/index.js'), 'db', 'push',
      '--skip-generate', '--schema', resolve(__dirname, '../../prisma/schema.prisma'),
    ], { env: { ...process.env, DATABASE_URL: url.toString() }, timeout: 120_000, stdio: 'pipe' });
    mockDb = new PrismaClient({ datasources: { db: { url: url.toString() } } });
    scoped = new Pool({ connectionString: databaseUrl, max: 1, options: '-c search_path=' + schema });
    await mockDb.user.createMany({ data: [owner, viewer, peer, outsider].map(id => ({ id, username: id })) });
    await mockDb.conversation.createMany({ data: [
      { id: source, name: 'Public News', type: 'CHANNEL', isGroup: true, visibility: 'PUBLIC' },
      { id: group, name: 'Project Group', type: 'GROUP', isGroup: true },
      { id: direct, type: 'DIRECT' },
      { id: channel, name: 'Editor Channel', type: 'CHANNEL', isGroup: true },
      { id: locked, name: 'Locked Channel', type: 'CHANNEL', isGroup: true },
    ] });
    await mockDb.participant.createMany({ data: [
      { userId: owner, conversationId: source, role: 'OWNER' },
      { userId: viewer, conversationId: source },
      { userId: viewer, conversationId: group },
      { userId: peer, conversationId: group },
      { userId: viewer, conversationId: direct },
      { userId: peer, conversationId: direct },
      { userId: viewer, conversationId: channel, role: 'ADMIN' },
      { userId: viewer, conversationId: locked },
    ] });
    await mockDb.message.create({ data: { id: 'historical', conversationId: source, senderId: owner, content: 'Existing public post' } });
    await scoped.query('DROP TABLE "SavedChatPost"; ALTER TABLE "Message" DROP COLUMN "forwarded";');
    const migration = await readFile(resolve(__dirname, '../../prisma/migrations/20261217100000_message_sharing_collections/migration.sql'), 'utf8');
    await scoped.query(migration);

    root = await mkdtemp(join(tmpdir(), 'vanta-share-'));
    for (const key of keys) delete process.env[key];
    process.env.UPLOAD_STORAGE_DIR = root;
    process.env.JWT_SECRET = 'isolated-message-share-ci-fixture-not-a-production-key';
    chat = require('../services/chat.service').chatService;
    uploads = require('../services/upload.service').uploadService;
    sharing = require('../services/message-share.service');
    story = new (require('../services/story.service').StoryService)();
    const app = express();
    app.use(express.json());
    // Production auth middleware is tested elsewhere; this local harness
    // selects only synthetic test accounts and is never mounted on production.
    app.use((req, res, next) => {
      const identity = req.get('x-qa-user');
      if (!identity || ![owner, viewer, peer, outsider].includes(identity)) { res.sendStatus(401); return; }
      (req as any).user = { userId: identity };
      next();
    });
    app.use(require('../routes/message-share.routes').messageShareRoutes);
    await new Promise<void>((done, reject) => {
      server = app.listen(0, '127.0.0.1', () => {
        base = 'http://127.0.0.1:' + (server!.address() as { port: number }).port;
        done();
      });
      server.once('error', reject);
    });
  }, 180_000);
  afterAll(async () => {
    try {
      if (server) { server.closeAllConnections(); await new Promise<void>(done => server!.close(() => done())); }
      if (mockDb) await mockDb.$disconnect();
      if (scoped) await scoped.end();
      if (admin && schema) await admin.query('DROP SCHEMA IF EXISTS "' + schema + '" CASCADE');
    } finally {
      if (admin) await admin.end();
      if (root) await rm(root, { recursive: true, force: true });
      for (const key of keys) {
        if (prior[key] === undefined) delete process.env[key];
        else process.env[key] = prior[key];
      }
    }
  });

  function request(path: string, method = 'GET', identity = viewer, body?: unknown) {
    return fetch(base + path, { method, headers: { 'x-qa-user': identity, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  }
  async function uploadImage(userId: string, bytes: Buffer, conversationId?: string) {
    const filename = randomUUID() + '.png';
    const filePath = join(root, filename);
    await writeFile(filePath, bytes);
    return uploads.uploadFile({ user: { userId } }, {
      filename, originalname: 'fixture.png', mimetype: 'image/png', path: filePath,
      size: bytes.length, destination: root,
    } as Express.Multer.File, conversationId
      ? { category: 'message', recordType: 'Conversation', recordId: conversationId, optimize: false }
      : { category: 'story', optimize: false });
  }

  test('migration preserves old posts and collections are separate, idempotent and private', async () => {
    await expect(mockDb.message.findUnique({ where: { id: 'historical' } })).resolves.toMatchObject({ content: 'Existing public post', forwarded: false });
    for (const kind of ['BOOKMARK', 'SAVED'] as const) {
      await sharing.saveChatPosts(viewer, ['historical'], kind);
      await sharing.saveChatPosts(viewer, ['historical'], kind);
      expect((await sharing.listChatPosts(viewer, kind)).items.map(item => item.messageId)).toEqual(['historical']);
      expect((await sharing.listChatPosts(outsider, kind)).items).toEqual([]);
      await expect(sharing.saveChatPosts(outsider, ['historical'], kind)).rejects.toThrow('unauthorized');
    }
    expect(await mockDb.savedChatPost.count()).toBe(2);
    await sharing.removeChatPost(viewer, 'historical', 'BOOKMARK');
    expect((await sharing.listChatPosts(viewer, 'BOOKMARK')).items).toEqual([]);
    expect((await sharing.listChatPosts(viewer, 'SAVED')).items).toHaveLength(1);
    await mockDb.messageHide.create({ data: { messageId: 'historical', userId: viewer } });
    expect((await sharing.listChatPosts(viewer, 'SAVED')).items).toEqual([]);
    await mockDb.messageHide.deleteMany({ where: { messageId: 'historical', userId: viewer } });
    expect((await sharing.listChatPosts(viewer, 'SAVED')).items).toHaveLength(1);
    // Physical source deletion cascades the private reference.
    await mockDb.message.delete({ where: { id: 'historical' } });
    expect(await mockDb.savedChatPost.count()).toBe(0);
  });

  test('search and forward real media into contacts, groups and channels with an independent copy', async () => {
    const destinationIds = [direct, group, channel];
    for (const [q, type, expected] of [['contact', 'DIRECT', direct], ['project', 'GROUP', group], ['editor', 'CHANNEL', channel]]) {
      const result = await sharing.shareDestinations(viewer, q, type);
      expect(result.items.map(item => item.id)).toContain(expected);
    }
    expect((await sharing.shareDestinations(viewer, 'Locked', 'CHANNEL')).items).toEqual([]);
    const original = await uploadImage(owner, png, source);
    const sourceMessage = await chat.sendMessage(source, owner, 'Photo caption', 'IMAGE', [{ fileId: original.id }]);
    const relay = '/share/media/' + sourceMessage.id + '/' + original.id + '?purpose=forward';
    expect((await request(relay, 'GET', outsider)).status).toBe(404);
    const response = await request(relay);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toContain('private');
    const bytes = Buffer.from(await response.arrayBuffer());
    expect(bytes.equals(png)).toBe(true);
    const posts = await sharing.prepareMessageShare(viewer, [sourceMessage.id], 'forward');
    await expect(sharing.validateForwardDestination(viewer, locked, posts)).rejects.toThrow('administrators');
    for (const destinationId of destinationIds) {
      const prepared = await request('/share/prepare', 'POST', viewer, { purpose: 'forward', destinationId, messageIds: [sourceMessage.id] });
      expect(prepared.status).toBe(200);
      const copy = await uploadImage(viewer, bytes, destinationId);
      const response = await request('/share/send', 'POST', viewer, { destinationId, messageId: sourceMessage.id, fileIds: [copy.id] });
      expect(response.status).toBe(201);
      const { data } = await response.json() as any;
      const persisted = await mockDb.message.findUniqueOrThrow({ where: { id: data.id }, include: { attachments: true } });
      expect(persisted).toMatchObject({ conversationId: destinationId, senderId: viewer, content: 'Photo caption', type: 'IMAGE', forwarded: true });
      const file = await mockDb.uploadedFile.findUniqueOrThrow({ where: { id: copy.id } });
      expect(file).toMatchObject({ recordType: 'Message', recordId: persisted.id, userId: viewer });
      expect(persisted.attachments[0].url).toBe(file.url);
      expect(copy.id).not.toBe(original.id);
      expect((await readFile(file.path!)).equals(png)).toBe(true);
      expect((await request('/share/send', 'POST', viewer, { destinationId, messageId: sourceMessage.id, fileIds: [copy.id] })).status).toBe(403);
    }
    await mockDb.participant.deleteMany({ where: { conversationId: source, userId: viewer } });
    expect((await request(relay)).status).toBe(404);
    const originalFile = await mockDb.uploadedFile.findUniqueOrThrow({ where: { id: original.id } });
    await rm(originalFile.path!);
    const copies = await mockDb.uploadedFile.findMany({ where: { userId: viewer, category: 'message' } });
    expect(copies).toHaveLength(3);
    for (const copy of copies) expect((await readFile(copy.path!)).equals(png)).toBe(true);
    // Restore membership for the next fixture.
    await mockDb.participant.create({ data: { conversationId: source, userId: viewer } });
  });

  test('public text Story is published and private content cannot be sent to Story or V-Ai', async () => {
    const publicPost = await chat.sendMessage(source, owner, 'Public announcement', 'TEXT');
    const privatePost = await chat.sendMessage(group, viewer, 'Private group conversation', 'TEXT');
    const [post] = await sharing.prepareMessageShare(viewer, [publicPost.id], 'story');
    const published = await story.createTextStory(viewer, post.content);
    await expect(mockDb.story.findUnique({ where: { id: published.id } })).resolves.toMatchObject({ userId: viewer, mediaType: 'TEXT', caption: 'Public announcement', publishStatus: 'PUBLISHED' });
    expect((await sharing.prepareMessageShare(viewer, [publicPost.id], 'ai'))[0].content).toBe('Public announcement');
    for (const purpose of ['story', 'ai'] as const) {
      await expect(sharing.prepareMessageShare(viewer, [privatePost.id], purpose)).rejects.toThrow('public channel');
    }
  });
});
