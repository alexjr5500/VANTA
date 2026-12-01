import { Pool } from 'pg';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'crypto';
jest.mock('../prisma', () => ({ prisma: {} }));
import { changeLiveViewerRoster } from '../services/live-viewer-roster';

const url = process.env.DATABASE_URL;
const suite = url && new URL(url).hostname === '127.0.0.1' && new URL(url).pathname === '/vanta_queue_test' ? describe : describe.skip;
suite('Live roster concurrency against disposable PostgreSQL', () => {
  let admin: Pool, pool: Pool, a: PrismaClient, b: PrismaClient, schema: string;
  beforeAll(async () => {
    schema = 'live_roster_' + randomUUID().replaceAll('-', '');
    admin = new Pool({ connectionString: url, max: 1 });
    await admin.query('CREATE SCHEMA "' + schema + '"');
    pool = new Pool({ connectionString: url, options: '-c search_path=' + schema });
    const isolated = new URL(url!);
    isolated.searchParams.set('schema', schema);
    a = new PrismaClient({ datasources: { db: { url: isolated.toString() } } });
    b = new PrismaClient({ datasources: { db: { url: isolated.toString() } } });
    await pool.query(`
      CREATE TABLE "LiveStream" (id text primary key, "hostId" text NOT NULL, active boolean NOT NULL, status text NOT NULL, "moderationRemovedAt" timestamp, "bannedUsers" text, "peakViewers" int NOT NULL DEFAULT 0, "viewerCount" int NOT NULL DEFAULT 0, "totalViewers" int NOT NULL DEFAULT 0, "updatedAt" timestamp NOT NULL DEFAULT now());
      CREATE TABLE "StreamViewer" (id text primary key, "streamId" text NOT NULL REFERENCES "LiveStream"(id), "userId" text NOT NULL, "joinedAt" timestamp NOT NULL DEFAULT now(), UNIQUE("streamId","userId"));
      CREATE TABLE "UserSettings" (id text primary key, "userId" text NOT NULL UNIQUE, "liveStreamVisibility" text, "privacyLiveStream" text);
      CREATE TABLE "Follow" (id text primary key, "followerId" text NOT NULL, "followingId" text NOT NULL, UNIQUE("followerId","followingId"));
    `);
  });
  afterAll(async () => {
    if (a) await a.$disconnect(); if (b) await b.$disconnect();
    if (pool) await pool.end();
    if (admin && schema) { await admin.query('DROP SCHEMA IF EXISTS "' + schema + '" CASCADE'); await admin.end(); }
  });
  beforeEach(async () => {
    await pool.query('TRUNCATE "StreamViewer","LiveStream","UserSettings","Follow"');
    await pool.query('INSERT INTO "LiveStream"(id,"hostId",active,status) VALUES ($1,$2,true,$3)', ['live','host','LIVE']);
  });
  const change = (db: PrismaClient, user: string, action: 'join'|'leave' = 'join') => changeLiveViewerRoster(db,'live',user,action);
  const metrics = async () => (await pool.query('SELECT "viewerCount","peakViewers","totalViewers" FROM "LiveStream" WHERE id=$1',['live'])).rows[0];
  test('concurrent duplicate and distinct joins preserve exact counters and peak', async () => {
    await Promise.all([change(a,'viewer1'), change(b,'viewer1'), change(a,'viewer2'), change(b,'viewer3')]);
    expect(await metrics()).toEqual({ viewerCount:3, peakViewers:3, totalViewers:3 });
    expect((await pool.query('SELECT count(*)::int AS n FROM "StreamViewer"')).rows[0].n).toBe(3);
    await Promise.all([change(a,'viewer1','leave'), change(b,'viewer2','leave'),change(b,'viewer1','leave')]);
    expect(await metrics()).toEqual({ viewerCount:1, peakViewers:3, totalViewers:3 });
    await change(a,'viewer1');
    expect(await metrics()).toEqual({ viewerCount:2, peakViewers:3, totalViewers:4 });
  });
  test('rejects privacy-restricted, banned and ended joins without altering counts', async () => {
    await pool.query('INSERT INTO "UserSettings" (id,"userId","liveStreamVisibility","privacyLiveStream") VALUES ($1,$2,$3,$4)',['settings-host','host','followers','everyone']);
    await expect(change(a,'viewer1')).rejects.toThrow('Stream not found');
    await pool.query('INSERT INTO "Follow" (id,"followerId","followingId") VALUES ($1,$2,$3)',['follow-viewer1-host','viewer1','host']);
    await expect(change(a,'viewer1')).resolves.toBe(1);
    await pool.query('UPDATE "LiveStream" SET "bannedUsers"=$1 WHERE id=$2',['["viewer1"]','live']);
    await expect(change(b,'viewer1')).rejects.toThrow('banned');
    await pool.query('UPDATE "LiveStream" SET active=false,status=$1 WHERE id=$2',['ENDED','live']);
    await expect(change(a,'viewer2')).rejects.toThrow('Stream is not live');
    expect(await metrics()).toEqual({ viewerCount:1, peakViewers:1, totalViewers:1 });
  });
});
