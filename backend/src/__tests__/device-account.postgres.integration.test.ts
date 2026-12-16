import { PrismaClient } from '@prisma/client';
import { Pool } from 'pg';
import { randomUUID, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import jwt from 'jsonwebtoken';
let mockDb: PrismaClient;
jest.mock('../prisma', () => ({ get prisma() { return mockDb; } }));
jest.mock('../security/auditLog', () => ({ auditLog: { log: jest.fn().mockResolvedValue({}) } }));
import { deviceAccountManager, type DeviceSessionProof } from '../security/deviceAccountManager';
import { sessionManager } from '../security/sessionManager';
import { createDeviceRosterSecret } from '../security/deviceAccountPolicy';

const url = process.env.VANTA_AGE_REVIEW_CI_DATABASE_URL;
const suite = url ? describe : describe.skip;
suite('two-account device roster PostgreSQL transaction and recovery', () => {
  let admin: Pool, pool: Pool, schema: string;
  let a: DeviceSessionProof, b: DeviceSessionProof;
  const oldAccess = process.env.JWT_SECRET;
  const oldRefresh = process.env.JWT_REFRESH_SECRET;
  const accessSecret = randomBytes(32).toString('hex');
  const refreshSecret = randomBytes(32).toString('hex');
  async function seed(id: string): Promise<DeviceSessionProof> {
    const sessionId = 'session-' + id;
    const accessToken = jwt.sign({ type: 'access', userId: id, sessionId }, accessSecret, { expiresIn: '15m' });
    const refreshToken = jwt.sign({ type: 'refresh', userId: id, sessionId }, refreshSecret, { expiresIn: '7d' });
    await pool.query('INSERT INTO "User"(id,username,status,role,"dateOfBirth") VALUES ($1,$1,$2,$3,$4)', [id,'ACTIVE','USER',new Date('1990-01-01')]);
    await pool.query('INSERT INTO "Session"(id,"userId",token,"refreshToken","expiresAt","refreshExpiresAt") VALUES ($1,$2,$3,$4,$5,$6)',
      [sessionId,id,accessToken,refreshToken,new Date(Date.now()+900000),new Date(Date.now()+86400000)]);
    return { userId: id, sessionId, accessToken };
  }
  beforeAll(async () => {
    if (!url || !['localhost','127.0.0.1'].includes(new URL(url).hostname) || !new URL(url).pathname.endsWith('_test')) throw new Error('Disposable PostgreSQL required');
    process.env.JWT_SECRET=accessSecret; process.env.JWT_REFRESH_SECRET=refreshSecret;
    schema='device_ci_'+randomUUID().replace(/-/g,'');
    admin=new Pool({connectionString:url,max:1});
    await admin.query('CREATE SCHEMA "'+schema+'"');
    pool=new Pool({connectionString:url,max:2,options:'-c search_path='+schema});
    const dbUrl=new URL(url);dbUrl.searchParams.set('schema',schema);
    mockDb=new PrismaClient({datasources:{db:{url:dbUrl.toString()}}});
    await pool.query(`
      CREATE TABLE "User"(id text PRIMARY KEY,username text NOT NULL,status text NOT NULL,role text NOT NULL,"dateOfBirth" timestamp,"fullName" text, avatar text);
      CREATE TABLE "Session"(id text PRIMARY KEY,"userId" text NOT NULL,token text UNIQUE NOT NULL,"refreshToken" text,"deviceFingerprint" text,"isTrusted" boolean DEFAULT false NOT NULL,"expiresAt" timestamp NOT NULL,"refreshExpiresAt" timestamp,"userAgent" text,"ipAddress" text,"lastActiveAt" timestamp,"createdAt" timestamp DEFAULT now() NOT NULL,"oauthExchangeCode" text,"oauthExchangeExpiresAt" timestamp,"adminTwoFactorVerifiedAt" timestamp);
    `);
    for (const migration of ['20261215013000_device_account_roster','20261215013500_device_account_session_parking','20261215015000_device_account_recovery_receipt']) {
      await pool.query(readFileSync(resolve(__dirname,'../../prisma/migrations',migration,'migration.sql'),'utf8'));
    }
  });
  beforeEach(async () => {
    await pool.query('TRUNCATE "DeviceAccountRoster","DeviceAccountMembership","Session","User"');
    a=await seed('alice'); b=await seed('bob');
  });
  afterAll(async () => {
    await mockDb?.$disconnect(); await pool?.end();
    if (admin && schema) await admin.query('DROP SCHEMA "'+schema+'" CASCADE');
    await admin?.end();
    if(oldAccess===undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET=oldAccess;
    if(oldRefresh===undefined) delete process.env.JWT_REFRESH_SECRET; else process.env.JWT_REFRESH_SECRET=oldRefresh;
  });
  test('parks Bob, switches Alice to Bob and recovers the exact lost response only once', async () => {
    const {secret}=await deviceAccountManager.create(a);
    await deviceAccountManager.enroll(secret,a,b);
    const parked=await mockDb.session.findUniqueOrThrow({where:{id:b.sessionId}});
    expect(parked.deviceAccountParked).toBe(true);
    await expect(sessionManager.refreshTokens(parked.refreshToken!)).rejects.toThrow('Session inactive');
    await pool.query('UPDATE "User" SET avatar=$1 WHERE id=$2', ['https://example.invalid/avatar.png','bob']);
    const roster = await deviceAccountManager.list(secret,a);
    expect(roster.accounts.map(x=>x.id)).toEqual(['alice','bob']);
    expect(roster.accounts[1].avatarUrl).toBe('https://example.invalid/avatar.png');
    const nonce=createDeviceRosterSecret();
    const switched=await deviceAccountManager.switchTo(secret,a,b.userId,nonce);
    expect(switched.userId).toBe('bob');
    expect((await mockDb.session.findUniqueOrThrow({where:{id:a.sessionId}})).deviceAccountParked).toBe(true);
    await expect(deviceAccountManager.list(secret,a)).rejects.toThrow('UNAUTHORIZED');
    await expect(deviceAccountManager.recoverSwitch(secret,a,'bob',createDeviceRosterSecret())).rejects.toThrow();
    const recovered=await deviceAccountManager.recoverSwitch(secret,a,'bob',nonce);
    expect(recovered.token).toBe(switched.token);
    expect(recovered.refreshToken).toBe(switched.refreshToken);
    await expect(deviceAccountManager.recoverSwitch(secret,a,'bob',nonce)).rejects.toThrow();
    const bob={...b,accessToken:recovered.token};
    expect((await deviceAccountManager.list(secret,bob)).activeId).toBe('bob');
    const back=await deviceAccountManager.switchTo(secret,bob,'alice',createDeviceRosterSecret());
    expect(back.userId).toBe('alice');
    expect((await mockDb.session.findUniqueOrThrow({where:{id:b.sessionId}})).deviceAccountParked).toBe(true);
  });
  test('logs out only the departing account and retains two other saved sessions', async () => {
    const c = await seed('charlie');
    const {secret}=await deviceAccountManager.create(a);
    await deviceAccountManager.enroll(secret,a,b);
    await deviceAccountManager.enroll(secret,a,c);
    const nonce=createDeviceRosterSecret();
    const switched=await deviceAccountManager.switchTo(secret,a,b.userId,nonce,true);
    expect(await mockDb.session.findUnique({where:{id:a.sessionId}})).toBeNull();
    expect((await mockDb.session.findUniqueOrThrow({where:{id:c.sessionId}})).deviceAccountParked).toBe(true);
    await expect(deviceAccountManager.recoverSwitch(secret,a,'bob',nonce)).rejects.toThrow();
    await expect(deviceAccountManager.recoverSwitch(secret,a,'bob',createDeviceRosterSecret(),true)).rejects.toThrow();
    const recovered=await deviceAccountManager.recoverSwitch(secret,a,'bob',nonce,true);
    expect(recovered.token).toBe(switched.token);
    await expect(deviceAccountManager.recoverSwitch(secret,a,'bob',nonce,true)).rejects.toThrow();
    const bob={...b,accessToken:switched.token};
    expect((await deviceAccountManager.list(secret,bob)).accounts.map(x=>x.id)).toEqual(['bob','charlie']);
    await expect(deviceAccountManager.closeLast(secret,bob)).rejects.toThrow('CONFLICT');
    const next=await deviceAccountManager.switchTo(secret,bob,'charlie',createDeviceRosterSecret(),true);
    expect(await mockDb.session.findUnique({where:{id:b.sessionId}})).toBeNull();
    const charlie={...c,accessToken:next.token};
    expect((await deviceAccountManager.list(secret,charlie)).accounts.map(x=>x.id)).toEqual(['charlie']);
    await deviceAccountManager.closeLast(secret,charlie);
    expect(await mockDb.session.count()).toBe(0);
    expect(await mockDb.deviceAccountRoster.count()).toBe(0);
  });
  test('rejects cross-roster access and prevents concurrent activation of two accounts', async () => {
    const {secret}=await deviceAccountManager.create(a);
    await deviceAccountManager.enroll(secret,a,b);
    await expect(deviceAccountManager.switchTo(createDeviceRosterSecret(),a,'bob',createDeviceRosterSecret())).rejects.toThrow();
    const results=await Promise.allSettled([deviceAccountManager.switchTo(secret,a,'bob',createDeviceRosterSecret()),deviceAccountManager.switchTo(secret,a,'bob',createDeviceRosterSecret())]);
    expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);
    expect(await mockDb.session.count({where:{deviceAccountParked:false}})).toBe(1);
  });
  test('a fresh session with a stale cookie can start a new list but cannot inherit old accounts', async () => {
    const {secret}=await deviceAccountManager.create(a);
    await deviceAccountManager.enroll(secret,a,b);
    const id='alice-new-session';
    const accessToken=jwt.sign({type:'access',userId:a.userId,sessionId:id},accessSecret,{expiresIn:'15m'});
    const refreshToken=jwt.sign({type:'refresh',userId:a.userId,sessionId:id},refreshSecret,{expiresIn:'7d'});
    await pool.query('INSERT INTO "Session"(id,"userId",token,"refreshToken","expiresAt","refreshExpiresAt") VALUES ($1,$2,$3,$4,$5,$6)',[id,a.userId,accessToken,refreshToken,new Date(Date.now()+900000),new Date(Date.now()+86400000)]);
    const fresh={userId:a.userId,sessionId:id,accessToken};
    await expect(deviceAccountManager.list(secret,fresh)).rejects.toThrow('ROSTER_STALE');
    const next=await deviceAccountManager.reconnect(fresh);
    expect((await deviceAccountManager.list(next.secret,fresh)).accounts.map(x=>x.id)).toEqual(['alice']);
    expect((await deviceAccountManager.list(secret,a)).accounts.map(x=>x.id)).toEqual(['alice','bob']);
    await expect(deviceAccountManager.switchTo(next.secret,fresh,'bob',createDeviceRosterSecret())).rejects.toThrow('UNAUTHORIZED');
  });
  test('explicit reconnect by exact active session revokes only its parked memberships', async () => {
    const {secret}=await deviceAccountManager.create(a);
    await deviceAccountManager.enroll(secret,a,b);
    const next=await deviceAccountManager.reconnect(a);
    await expect(deviceAccountManager.list(secret,a)).rejects.toThrow('ROSTER_STALE');
    expect((await deviceAccountManager.list(next.secret,a)).accounts.map(x=>x.id)).toEqual(['alice']);
    expect(await mockDb.session.findUnique({where:{id:b.sessionId}})).toBeNull();
  });
  test('reports an ineligible candidate without weakening privileged account policy', async () => {
    const {secret}=await deviceAccountManager.create(a);
    await pool.query('UPDATE "User" SET role=$1 WHERE id=$2',['ADMIN',b.userId]);
    await expect(deviceAccountManager.enroll(secret,a,b)).rejects.toThrow('CANDIDATE_INELIGIBLE');
    expect((await deviceAccountManager.list(secret,a)).accounts.map(x=>x.id)).toEqual(['alice']);
  });
  test('refuses recovery after the issued pair has changed', async () => {
    const {secret}=await deviceAccountManager.create(a);
    await deviceAccountManager.enroll(secret,a,b);
    const nonce=createDeviceRosterSecret();
    const switched=await deviceAccountManager.switchTo(secret,a,'bob',nonce);
    await sessionManager.refreshTokens(switched.refreshToken);
    await expect(deviceAccountManager.recoverSwitch(secret,a,'bob',nonce)).rejects.toThrow('REAUTHENTICATE');
  });
});
