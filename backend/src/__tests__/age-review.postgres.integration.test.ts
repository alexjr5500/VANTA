import express from 'express';
import { Server } from 'http';
import { AddressInfo } from 'net';
import { Pool } from 'pg';
import { PrismaClient } from '@prisma/client';
import { randomBytes, randomUUID } from 'crypto';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import jwt from 'jsonwebtoken';
import sharp from 'sharp';
let mockDb: PrismaClient;
jest.mock('../prisma', () => ({ get prisma() { return mockDb; } }));
import { authenticate, requireAdminTwoFactorVerified, requirePermission, requireRole } from '../security/authMiddleware';
import { Permission, Role } from '../security/rbac';
import { reviewUpload, submitAgeReview, ownAgeReview, adminAgeReviews, adminAgeEvidence, decideAgeReview, sweepAgeReviews, placeAgeEvidenceHold, releaseAgeEvidenceHold } from '../services/age-review.service';
import { ageEligibility } from '../security/ageEligibility';

const url = process.env.VANTA_AGE_REVIEW_CI_DATABASE_URL;
const suite = url ? describe : describe.skip;
suite('Age review HTTP lifecycle with isolated PostgreSQL and synthetic images', () => {
  let admin: Pool, pool: Pool, schema: string, server: Server, base: string;
  const key = randomBytes(32).toString('hex');
  const secret = randomBytes(32).toString('hex');
  const envNames = ['JWT_SECRET', 'VANTA_AGE_REVIEW_KEY', 'VANTA_AGE_REVIEW_ENABLED'] as const;
  const originalEnv = envNames.map(name => process.env[name]);
  const tokens: Record<string,string> = {};
  const child = new Date();
  child.setUTCFullYear(child.getUTCFullYear() - 12);
  child.setUTCHours(0,0,0,0);
  const adult = '1990-01-02';
  let selfie: Buffer, idImage: Buffer;

  async function call(path: string, actor?: string, body?: FormData | Record<string,unknown>) {
    const headers: Record<string,string> = {};
    if (actor) headers.Authorization = 'Bearer ' + tokens[actor];
    if (body && !(body instanceof FormData)) headers['Content-Type'] = 'application/json';
    const response = await fetch(base + path, { method: body ? 'POST' : 'GET', headers, body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined });
    return { code: response.status, cache: response.headers.get('cache-control'), body: await response.json() as any };
  }
  function form(dob=adult, second=true) {
    const f = new FormData();
    f.append('dateOfBirth',dob); f.append('acknowledged','true');
    f.append('selfie',new Blob([new Uint8Array(selfie)],{type:'image/png'}),'synthetic-selfie.png');
    if(second) f.append('identityDocument',new Blob([new Uint8Array(idImage)],{type:'image/png'}),'synthetic-id.png');
    return f;
  }
  const submit = (who='owner') => call('/api/auth/age-review',who,form());
  const evidence = (id:string,who='reviewer') => call('/api/admin/age-reviews/'+id+'/evidence',who,{});
  const decide = (id:string,who='reviewer',decision='APPROVED',verifiedDob=adult) => call('/api/admin/age-reviews/'+id+'/decision',who,{decision,verifiedDob,confirmed:true});
  async function eligible(who:string) {
    const row=await mockDb.user.findUniqueOrThrow({where:{id:who},select:{dateOfBirth:true}});
    return ageEligibility(row.dateOfBirth);
  }
  beforeAll(async()=>{
    if (!url || !['localhost','127.0.0.1'].includes(new URL(url).hostname) || !new URL(url).pathname.endsWith('_test')) throw new Error('Disposable local PostgreSQL database required');
    process.env.JWT_SECRET=secret;
    process.env.VANTA_AGE_REVIEW_KEY=key;
    schema='age_ci_'+randomUUID().replace(/-/g,'');
    admin=new Pool({connectionString:url,max:1});
    await admin.query('CREATE SCHEMA "'+schema+'"');
    pool=new Pool({connectionString:url,max:2,options:'-c search_path='+schema});
    const dbUrl=new URL(url);dbUrl.searchParams.set('schema',schema);
    mockDb=new PrismaClient({datasources:{db:{url:dbUrl.toString()}}});
    await pool.query(`
      CREATE TABLE "User"(id text PRIMARY KEY,username text NOT NULL,status text NOT NULL,role text NOT NULL,"dateOfBirth" timestamp,age int,"suspendedAt" timestamp,"suspendedUntil" timestamp,"updatedAt" timestamp NOT NULL DEFAULT now());
      CREATE TABLE "Session"(id text PRIMARY KEY,"userId" text NOT NULL,token text UNIQUE NOT NULL,"refreshToken" text,"deviceFingerprint" text,"isTrusted" boolean DEFAULT false NOT NULL,"expiresAt" timestamp NOT NULL,"refreshExpiresAt" timestamp,"userAgent" text,"ipAddress" text,"lastActiveAt" timestamp,"createdAt" timestamp DEFAULT now() NOT NULL,"oauthExchangeCode" text,"oauthExchangeExpiresAt" timestamp,"adminTwoFactorVerifiedAt" timestamp);
      CREATE TABLE "SecurityLog"(id text PRIMARY KEY,"userId" text,action text NOT NULL,"ipAddress" text,"userAgent" text,metadata text,"previousHash" text,hash text,"createdAt" timestamp NOT NULL DEFAULT now());
    `);
    await pool.query(readFileSync(resolve(__dirname,'../../prisma/migrations/20261205190000_age_eligibility_review/migration.sql'),'utf8'));
    await pool.query(readFileSync(resolve(__dirname,'../../prisma/migrations/20261206120000_age_review_evidence_hold/migration.sql'),'utf8'));
    for (const [name,role,dob,mfa] of [
      ['owner','USER',child,false], ['other','USER',child,false], ['reviewer','ADMIN',new Date(adult),true], ['reviewer2','ADMIN',new Date(adult),true], ['nomfa','ADMIN',new Date(adult),false], ['moderator','MODERATOR',new Date(adult),true], ['custodian','CEO',new Date(adult),true], ['custodian2','SUPER_ADMIN',new Date(adult),true],
    ] as const) {
      const sessionId='session-'+name;
      const token=jwt.sign({userId:name,sessionId,type:'access'},secret,{expiresIn:'1h'});
      tokens[name]=token;
      await pool.query('INSERT INTO "User"(id,username,status,role,"dateOfBirth") VALUES ($1,$1,\'ACTIVE\',$2,$3)',[name,role,dob]);
      await pool.query('INSERT INTO "Session"(id,"userId",token,"expiresAt","adminTwoFactorVerifiedAt") VALUES ($1,$2,$3,$4,$5)',[sessionId,name,token,new Date(Date.now()+3600000),mfa?new Date():null]);
    }
    // Fictional geometric images, not real people or government-issued credentials.
    selfie=await sharp({create:{width:320,height:320,channels:3,background:'#225588'}}).png().toBuffer();
    idImage=await sharp({create:{width:480,height:320,channels:3,background:'#ddddaa'}}).png().toBuffer();
    const app=express();app.use(express.json());
    app.get('/api/auth/age-review',authenticate,ownAgeReview);
    app.post('/api/auth/age-review',authenticate,reviewUpload,submitAgeReview);
    app.get('/api/test/protected',authenticate,(_req,res)=>{res.json({allowed:true});});
    const reviewer=express.Router();
    reviewer.use(authenticate,requireRole(Role.ADMIN,Role.CEO,Role.SUPER_ADMIN,Role.MODERATOR),requireAdminTwoFactorVerified,requirePermission(Permission.MANAGE_VERIFICATION));
    reviewer.get('/',adminAgeReviews);
    reviewer.post('/:id/evidence',adminAgeEvidence);
    reviewer.post('/:id/decision',decideAgeReview);
    reviewer.post('/:id/hold',requireRole(Role.CEO,Role.SUPER_ADMIN),placeAgeEvidenceHold);
    reviewer.post('/:id/hold/release',requireRole(Role.CEO,Role.SUPER_ADMIN),releaseAgeEvidenceHold);
    app.use('/api/admin/age-reviews',reviewer);
    server=await new Promise<Server>(r=>{const instance=app.listen(0,'127.0.0.1',()=>r(instance));});
    base='http://127.0.0.1:'+(server.address() as AddressInfo).port;
  });
  beforeEach(async()=>{
    process.env.VANTA_AGE_REVIEW_ENABLED='true';
    await pool.query('TRUNCATE "AgeEligibilityReview","SecurityLog"');
    await pool.query('UPDATE "User" SET status=\'ACTIVE\',"dateOfBirth"=$1 WHERE id IN (\'owner\',\'other\')',[child]);
  });
  afterAll(async()=>{
    if(server)await new Promise<void>((r,j)=>server.close(e=>e?j(e):r()));
    if(mockDb)await mockDb.$disconnect();
    if(pool)await pool.end();
    if(admin&&schema){await admin.query('DROP SCHEMA IF EXISTS "'+schema+'" CASCADE');await admin.end();}
    envNames.forEach((name,i)=>{if(originalEnv[i]===undefined)delete process.env[name];else process.env[name]=originalEnv[i];});
  });

  test('submit, isolate, inspect, verify and restore only after adult approval',async()=>{
    expect((await call('/api/test/protected','owner')).code).toBe(403);
    expect((await call('/api/auth/age-review',undefined,form())).code).toBe(401);
    expect((await call('/api/auth/age-review','owner',form(adult,false))).code).toBe(400);
    expect((await call('/api/auth/age-review','owner',form(child.toISOString().slice(0,10)))).code).toBe(400);
    const result=await submit();
    expect(result.code).toBe(201);expect(result.cache).toBe('no-store');
    const id=result.body.review.id;
    expect((await submit()).body.review.id).toBe(id);
    expect(await mockDb.ageEligibilityReview.count()).toBe(1);
    const stored=await mockDb.ageEligibilityReview.findUniqueOrThrow({where:{id}});
    expect(stored.selfie).not.toBeNull();
    expect(Buffer.from(stored.selfie!).equals(await sharp(selfie).jpeg({quality:90}).toBuffer())).toBe(false);
    expect((await call('/api/auth/age-review','other')).body.review).toBeNull();
    expect((await call('/api/auth/age-review','owner')).body.review).not.toHaveProperty('selfie');
    expect((await call('/api/test/protected','owner')).code).toBe(403);
    expect((await evidence(id,'other')).code).toBe(403);
    expect((await evidence(id,'nomfa')).code).toBe(403);
    expect((await evidence(id,'moderator')).code).toBe(403);
    expect((await decide(id)).code).toBe(409);
    const images=await evidence(id);
    expect(images.code).toBe(200);expect(images.cache).toBe('no-store');
    expect((await sharp(Buffer.from(images.body.selfie,'base64')).metadata()).format).toBe('jpeg');
    expect((await sharp(Buffer.from(images.body.identityDocument,'base64')).metadata()).format).toBe('jpeg');
    expect((await decide(id,'reviewer2')).code).toBe(409);
    expect((await decide(id,'reviewer','APPROVED','1990-01-03')).code).toBe(409);
    expect(await eligible('owner')).toBe('underage');
    const decisions=await Promise.all([decide(id),decide(id)]);
    expect(decisions.map(x=>x.code).sort()).toEqual([200,409]);
    expect(await eligible('owner')).toBe('adult');
    expect((await call('/api/test/protected','owner')).code).toBe(200);
    expect((await call('/api/auth/age-review','owner')).body.review.status).toBe('APPROVED');
    expect(await mockDb.ageEligibilityReview.findUnique({where:{id}})).toMatchObject({status:'APPROVED',selfie:null,identityDocument:null});
    expect((await evidence(id)).code).toBe(404);
    const events=await mockDb.securityLog.findMany({where:{action:{startsWith:'AGE_REVIEW_'}},select:{action:true,metadata:true,hash:true}});
    expect(events.map(e=>e.action).sort()).toEqual(['AGE_REVIEW_APPROVED','AGE_REVIEW_EVIDENCE_VIEWED','AGE_REVIEW_SUBMITTED']);
    expect(events.every(e=>e.hash&&!e.metadata?.includes(adult))).toBe(true);
  });
  test('natural adulthood or changed DOB fences evidence access; obsolete evidence is erased even with rollout disabled',async()=>{
    const first=await submit();expect(first.code).toBe(201);
    const id=first.body.review.id;
    const other=await submit('other');expect(other.code).toBe(201);
    const changedDob=new Date(child);changedDob.setUTCDate(changedDob.getUTCDate()-1);
    await mockDb.user.update({where:{id:'other'},data:{dateOfBirth:changedDob},select:{id:true}});
    expect((await evidence(other.body.review.id)).code).toBe(404);
    await mockDb.user.update({where:{id:'owner'},data:{dateOfBirth:new Date(adult)},select:{id:true}});
    expect(await eligible('owner')).toBe('adult');
    expect((await evidence(id)).code).toBe(404);
    const queue=await call('/api/admin/age-reviews','reviewer');
    expect(queue.code).toBe(200);
    expect(queue.body.reviews.some((row:{id:string})=>row.id===id)).toBe(false);
    process.env.VANTA_AGE_REVIEW_ENABLED='false';
    await sweepAgeReviews();
    expect(await mockDb.ageEligibilityReview.findUnique({where:{id}})).toMatchObject({status:'EXPIRED',selfie:null,identityDocument:null,viewedBy:null});
    expect(await mockDb.ageEligibilityReview.findUnique({where:{id:other.body.review.id}})).toMatchObject({status:'EXPIRED',selfie:null,identityDocument:null,viewedBy:null});
    expect(await eligible('owner')).toBe('adult');
    expect(await eligible('other')).toBe('underage');
    expect((await call('/api/test/protected','other')).code).toBe(403);
  });

  test('authorized hold survives expiry, blocks replacement and requires independent release',async()=>{
    const submitted=await submit();expect(submitted.code).toBe(201);
    const id=submitted.body.review.id;
    const holdPath='/api/admin/age-reviews/'+id+'/hold';
    expect((await call(holdPath,'reviewer',{reason:'LEGAL_CLAIM',confirmed:true})).code).toBe(403);
    const placed=await call(holdPath,'custodian',{reason:'LEGAL_CLAIM',confirmed:true});
    expect(placed.code).toBe(201);
    expect(placed.body).not.toHaveProperty('heldSelfie');
    const stored=await mockDb.ageEligibilityReview.findUniqueOrThrow({where:{id}});
    expect(stored.heldSelfie).toEqual(stored.selfie);
    expect(stored.heldIdentityDocument).toEqual(stored.identityDocument);
    await mockDb.ageEligibilityReview.update({where:{id},data:{expiresAt:new Date(0)},select:{id:true}});
    await sweepAgeReviews();
    expect((await evidence(id)).code).toBe(404);
    expect((await submit()).code).toBe(409);
    expect(await mockDb.ageEligibilityReview.findUnique({where:{id}})).toMatchObject({status:'EXPIRED',selfie:null,identityDocument:null,heldSelfie:stored.heldSelfie});
    await expect(mockDb.ageEligibilityReview.deleteMany({where:{id}})).rejects.toThrow();
    const release={reference:placed.body.reference,confirmed:true};
    expect((await call(holdPath+'/release','custodian',release)).code).toBe(409);
    expect((await call(holdPath+'/release','custodian2',release)).code).toBe(200);
    expect(await mockDb.ageEligibilityReview.findUnique({where:{id}})).toMatchObject({holdReference:null,heldSelfie:null,heldIdentityDocument:null});
    expect(await eligible('owner')).toBe('underage');
    expect((await submit()).code).toBe(201);
  });
  test('reject and expire erase evidence without restoring access; rollout fails closed',async()=>{
    process.env.VANTA_AGE_REVIEW_ENABLED='false';
    expect((await submit()).code).toBe(503);
    process.env.VANTA_AGE_REVIEW_ENABLED='true';
    const first=await submit();expect(first.code).toBe(201);
    const id=first.body.review.id;expect((await evidence(id)).code).toBe(200);
    expect((await decide(id,'reviewer','REJECTED')).code).toBe(200);
    expect(await eligible('owner')).toBe('underage');
    expect((await call('/api/test/protected','owner')).code).toBe(403);
    expect((await submit()).code).toBe(409);
    expect(await mockDb.ageEligibilityReview.findUnique({where:{id}})).toMatchObject({status:'REJECTED',selfie:null,identityDocument:null});
    const other=await submit('other');expect(other.code).toBe(201);
    const otherId=other.body.review.id;
    await mockDb.ageEligibilityReview.update({where:{id:otherId},data:{expiresAt:new Date(0)}});
    expect((await evidence(otherId)).code).toBe(404);
    expect((await call('/api/auth/age-review','other')).body.review.status).toBe('EXPIRED');
    await sweepAgeReviews();
    expect(await mockDb.ageEligibilityReview.findUnique({where:{id:otherId}})).toMatchObject({status:'EXPIRED',selfie:null,identityDocument:null});
    expect(await eligible('other')).toBe('underage');
  });
});
