import express from 'express';
import { Server } from 'http';
import { AddressInfo } from 'net';
import { Pool } from 'pg';
import { PrismaClient } from '@prisma/client';
import { randomBytes, randomUUID } from 'crypto';
import jwt from 'jsonwebtoken';

let mockDb: PrismaClient;
jest.mock('../prisma', () => ({ get prisma() { return mockDb; } }));
import { authenticate, requireAdminTwoFactorVerified, requirePermission, requireRole } from '../security/authMiddleware';
import { Permission, Role } from '../security/rbac';
import { getActiveCelebrations, getCelebrationConfig, saveCelebrationConfig } from '../controllers/celebrations.controller';
import { getChristmasHub } from '../controllers/christmas-hub.controller';
import { christmasGreeting } from '../services/christmas-hub';
import { buildAuditHash } from '../security/auditLog';

const url = process.env.VANTA_CELEBRATION_CI_DATABASE_URL;
const suite = url ? describe : describe.skip;
suite('Celebration admin HTTP lifecycle (disposable PostgreSQL)', () => {
  let admin: Pool, pool: Pool, schema: string, server: Server, base: string;
  const secret = randomBytes(32).toString('hex');
  const previousSecret = process.env.JWT_SECRET;
  const tokens: Record<string, string> = {};
  const path = '/api/admin/celebrations';
  const activePath = '/api/settings/celebrations/active';
  const hubPath = '/api/settings/celebrations/fixture-christmas/christmas';
  const event = {
    id: 'fixture-christmas', kind: 'christmas', title: 'Fixture Christmas', greeting: 'A synthetic greeting',
    startsAt: new Date(Date.now() - 3600000).toISOString(), endsAt: new Date(Date.now() + 3600000).toISOString(),
    enabled: true, countries: ['NG'],
  };

  async function call(route: string, who?: string, data?: object) {
    const headers: Record<string,string> = {};
    if (who) headers.Authorization = 'Bearer ' + tokens[who];
    if (data) headers['Content-Type'] = 'application/json';
    const response = await fetch(base + route, { method: data ? 'PUT' : 'GET', headers, body: data ? JSON.stringify(data) : undefined });
    return { status: response.status, cache: response.headers.get('cache-control'), body: await response.json() as any };
  }

  beforeAll(async () => {
    if (!url || !['localhost','127.0.0.1'].includes(new URL(url).hostname) || !new URL(url).pathname.endsWith('_test')) throw new Error('Disposable local PostgreSQL database required');
    process.env.JWT_SECRET = secret;
    schema = 'celebration_ci_' + randomUUID().replace(/-/g, '');
    admin = new Pool({ connectionString: url, max: 1 });
    await admin.query('CREATE SCHEMA "' + schema + '"');
    pool = new Pool({ connectionString: url, max: 2, options: '-c search_path=' + schema });
    const dbUrl = new URL(url); dbUrl.searchParams.set('schema', schema);
    mockDb = new PrismaClient({ datasources: { db: { url: dbUrl.toString() } } });
    await pool.query(`
      CREATE TABLE "User"(id text PRIMARY KEY,username text NOT NULL,status text NOT NULL,role text NOT NULL,country text,"dateOfBirth" timestamp,age int,"suspendedAt" timestamp,"suspendedUntil" timestamp,"updatedAt" timestamp NOT NULL DEFAULT now());
      CREATE TABLE "Session"(id text PRIMARY KEY,"userId" text NOT NULL,token text UNIQUE NOT NULL,"refreshToken" text,"deviceFingerprint" text,"isTrusted" boolean DEFAULT false NOT NULL,"expiresAt" timestamp NOT NULL,"refreshExpiresAt" timestamp,"userAgent" text,"ipAddress" text,"lastActiveAt" timestamp,"createdAt" timestamp DEFAULT now() NOT NULL,"oauthExchangeCode" text,"oauthExchangeExpiresAt" timestamp,"adminTwoFactorVerifiedAt" timestamp,"deviceAccountParked" boolean NOT NULL DEFAULT false);
      CREATE TABLE "SecurityLog"(id text PRIMARY KEY,"userId" text,action text NOT NULL,"ipAddress" text,"userAgent" text,metadata text,"previousHash" text,hash text,"createdAt" timestamp NOT NULL DEFAULT now());
      CREATE TABLE "UserSettings"(id text PRIMARY KEY,"userId" text UNIQUE NOT NULL,"accountType" text,"privacyProfile" text,discoverability boolean,"searchVisibility" boolean,"profileSearchVisibility" boolean);
      CREATE TABLE "BlockedUser"("userId" text,"targetId" text);
      CREATE TABLE "MutedUser"("userId" text,"targetId" text);
      CREATE TABLE "UploadedFile"(id text PRIMARY KEY,"recordType" text,"recordId" text,category text,"mimeType" text,url text,"createdAt" timestamp NOT NULL DEFAULT now(),"deletedAt" timestamp);
      CREATE TABLE "Post"(id text PRIMARY KEY,"authorId" text,content text,"createdAt" timestamp NOT NULL DEFAULT now(),"moderationRemovedAt" timestamp,"sensitiveContent" boolean NOT NULL DEFAULT false);
      CREATE TABLE "Video"(id text PRIMARY KEY,"creatorId" text,title text,description text,"thumbnailUrl" text,"videoUrl" text,"publishStatus" text,"createdAt" timestamp NOT NULL DEFAULT now(),"moderationRemovedAt" timestamp,"sensitiveContent" boolean NOT NULL DEFAULT false);
      CREATE TABLE "PlatformSetting"(id text PRIMARY KEY,key text UNIQUE NOT NULL,value text NOT NULL,type text NOT NULL DEFAULT 'STRING',description text,"updatedBy" text,"createdAt" timestamp NOT NULL DEFAULT now(),"updatedAt" timestamp NOT NULL DEFAULT now());
    `);
    for (const [name, role, country, mfa] of [
      ['admin','ADMIN','NG',true], ['admin2','CEO','NG',true], ['nomfa','ADMIN','NG',false],
      ['moderator','MODERATOR','NG',true], ['member','USER','Nigeria',false], ['outside','USER','China',false], ['unknown','USER',null,false],
    ] as const) {
      const sessionId = 'session-' + name;
      const token = jwt.sign({ userId: name, sessionId, type: 'access' }, secret, { expiresIn: '1h' });
      tokens[name] = token;
      await pool.query('INSERT INTO "User"(id,username,status,role,country,"dateOfBirth") VALUES ($1,$1,\'ACTIVE\',$2,$3,$4)', [name,role,country,new Date('1990-01-01')]);
      await pool.query('INSERT INTO "Session"(id,"userId",token,"expiresAt","adminTwoFactorVerifiedAt") VALUES ($1,$2,$3,$4,$5)', [sessionId,name,token,new Date(Date.now()+3600000).toISOString(),mfa?new Date().toISOString():null]);
    }
    const app = express(); app.use(express.json());
    const router = express.Router();
    router.use(authenticate, requireRole(Role.ADMIN, Role.CEO, Role.SUPER_ADMIN, Role.MODERATOR), requireAdminTwoFactorVerified);
    router.get('/celebrations', requirePermission(Permission.MANAGE_SETTINGS), getCelebrationConfig);
    router.put('/celebrations', requirePermission(Permission.MANAGE_SETTINGS), saveCelebrationConfig);
    app.use('/api/admin', router);
    app.get(activePath, authenticate, getActiveCelebrations);
    app.get('/api/settings/celebrations/:eventId/christmas', authenticate, getChristmasHub);
    server = await new Promise<Server>(resolve => { const instance = app.listen(0,'127.0.0.1', () => resolve(instance)); });
    base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  });
  afterAll(async () => {
    if (server) await new Promise<void>(resolve => { server.close(() => resolve()); });
    if (mockDb) await mockDb.$disconnect();
    if (pool) await pool.end();
    if (admin) { if (schema) await admin.query('DROP SCHEMA IF EXISTS "' + schema + '" CASCADE'); await admin.end(); }
    if (previousSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = previousSecret;
  });

  test('protects admin configuration and never exposes a draft to members', async () => {
    expect((await call(path)).status).toBe(401);
    for (const actor of ['member','moderator','nomfa']) {
      expect((await call(path,actor)).status).toBe(403);
      expect((await call(path,actor,{revision:0,enabled:true,celebrations:[event]})).status).toBe(403);
    }
    const read = await call(path,'admin');
    expect(read).toMatchObject({status:200,cache:'private, no-store',body:{revision:0,enabled:false,celebrations:[]}});
    expect((await call(activePath,'member')).body.celebrations).toEqual([]);
    expect((await call(activePath)).status).toBe(401);
  });

  test('create, edit, concurrent stale write, disable and delete; verify atomic audit chain', async () => {
    const create = await call(path,'admin',{revision:0,enabled:true,celebrations:[event]});
    expect(create.status).toBe(200);
    expect(create.body.revision).toBe(1);
    expect((await call(activePath,'member')).body.celebrations).toEqual([{id:event.id,kind:event.kind,title:event.title,greeting:event.greeting,endsAt:event.endsAt,postGreeting:christmasGreeting('member',event.id,event.startsAt)}]);
    expect((await call(activePath,'outside')).body.celebrations).toEqual([]);
    expect((await call(activePath,'unknown')).body.celebrations).toEqual([]);
    expect((await call(hubPath)).status).toBe(401);
    expect((await call(hubPath,'outside')).status).toBe(404);
    await pool.query(`
      INSERT INTO "UserSettings" VALUES ('private-settings','admin2','PRIVATE','private',true,true,true);
      INSERT INTO "BlockedUser" VALUES ('moderator','member');
      INSERT INTO "MutedUser" VALUES ('member','nomfa');
      INSERT INTO "Post"(id,"authorId",content,"sensitiveContent") VALUES
        ('public','admin','A festive post #Christmas',false),
        ('private','admin2','A private post #Christmas',false),
        ('blocked','moderator','A blocked post #Christmas',false),
        ('muted','nomfa','A muted post #Christmas',false),
        ('sensitive','admin','A sensitive post #Christmas',true),
        ('partial','admin','Another hashtag #ChristmasMarket',false);
      INSERT INTO "UploadedFile"(id,"recordType","recordId",category,"mimeType",url) VALUES
        ('photo','Post','public','post-image','image/jpeg','/uploads/public.jpg'),
        ('private-photo','Post','private','post-image','image/jpeg','/uploads/private.jpg');
      INSERT INTO "Video"(id,"creatorId",title,description,"videoUrl","publishStatus") VALUES
        ('reel','admin','Festive lights','#Christmas','/uploads/reel.mp4','PUBLISHED'),
        ('draft','admin','Draft','#Christmas','/uploads/reel.mp4','DRAFT');
    `);
    const hub = await call(hubPath,'member');
    expect(hub).toMatchObject({ status:200, cache:'private, no-store' });
    expect(hub.body.posts.map((post:{id:string})=>post.id)).toEqual(['public']);
    expect(hub.body.posts[0].photoUrl).toBe('/uploads/public.jpg');
    expect(hub.body.reels.map((reel:{id:string})=>reel.id)).toEqual(['reel']);
    const invalid = await call(path,'admin',{...create.body,celebrations:[{...event,endsAt:event.startsAt}]});
    expect(invalid.status).toBe(400);
    const versions = await Promise.all([
      call(path,'admin',{...create.body,celebrations:[{...event,title:'Updated A'}]}),
      call(path,'admin2',{...create.body,celebrations:[{...event,title:'Updated B'}]}),
    ]);
    expect(versions.map(v=>v.status).sort()).toEqual([200,409]);
    const current = (await call(path,'admin')).body;
    expect(current.revision).toBe(2);
    // Force audit append failure: config update must roll back entirely.
    await pool.query('ALTER TABLE "SecurityLog" ADD CONSTRAINT qa_reject_celebration CHECK (action <> \'CELEBRATIONS_UPDATED\') NOT VALID');
    try {
      expect((await call(path,'admin',{...current,enabled:false})).status).toBe(503);
      expect((await call(path,'admin')).body).toEqual(current);
    } finally { await pool.query('ALTER TABLE "SecurityLog" DROP CONSTRAINT qa_reject_celebration'); }
    const disabled = await call(path,'admin',{...current,enabled:false});
    expect(disabled.status).toBe(200);
    expect((await call(activePath,'member')).body.celebrations).toEqual([]);
    expect((await call(hubPath,'member')).status).toBe(404);
    const removed = await call(path,'admin',{...disabled.body,celebrations:[]});
    expect(removed).toMatchObject({status:200,body:{revision:4,enabled:false,celebrations:[]}});
    const audit = await mockDb.securityLog.findMany({where:{action:'CELEBRATIONS_UPDATED'},orderBy:{createdAt:'asc'}});
    expect(audit).toHaveLength(4);
    expect(audit.map(row=>JSON.parse(row.metadata!).next.revision)).toEqual([1,2,3,4]);
    for (const row of audit) expect(row.hash).toBe(buildAuditHash(row.previousHash ?? '',row));
    const all = await mockDb.securityLog.findMany({where:{hash:{not:null}},orderBy:[{createdAt:'asc'},{id:'asc'}]});
    for(let i=1;i<all.length;i++) expect(all[i].previousHash).toBe(all[i-1].hash);
  });
});
