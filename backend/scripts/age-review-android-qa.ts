// Local-only disposable Android QA fixture. Never start against a production DB.
import { existsSync, readFileSync, mkdirSync } from 'fs';
import { resolve } from 'path';
import { randomBytes, randomUUID } from 'crypto';
import { Pool } from 'pg';
import express from 'express';
import cors from 'cors';
import jwt from 'jsonwebtoken';
import sharp from 'sharp';
import { createServer, request } from 'http';
import { spawn } from 'child_process';

async function main(){
  const root=resolve(__dirname,'../..');
  if(process.env.VANTA_LOCAL_AGE_QA!=='true' || [resolve(root,'.env'),resolve(root,'backend/.env'),resolve(process.cwd(),'.env'),resolve(root,'frontend/.env'),resolve(root,'frontend/.env.local'),resolve(root,'frontend/.env.production'),resolve(root,'frontend/.env.production.local')].some(existsSync)) throw Error('Use a clean checkout with explicit local QA configuration and no environment files.');
  const raw=process.env.VANTA_AGE_QA_DATABASE_URL;
  if(!raw)throw Error('Disposable QA database URL required');
  const url=new URL(raw);
  if(!['postgresql:','postgres:'].includes(url.protocol)||url.hostname!=='127.0.0.1'||url.pathname!=='/vanta_age_android_test'||url.search||url.hash)throw Error('Refusing nonlocal or non-QA database');
  const schema='age_android_'+randomUUID().replace(/-/g,'');
  const admin=new Pool({connectionString:raw,max:1});
  await admin.query('CREATE SCHEMA "'+schema+'"');
  const pool=new Pool({connectionString:raw,max:2,options:'-c search_path='+schema});
  url.searchParams.set('schema',schema);
  // No credentials are read from production or copied into this fixture.
  process.env.DATABASE_URL=url.toString();
  process.env.JWT_SECRET=randomBytes(32).toString('hex');
  process.env.VANTA_AGE_REVIEW_KEY=randomBytes(32).toString('hex');
  process.env.VANTA_AGE_REVIEW_ENABLED='true';
  process.env.VANTA_AGE_EVIDENCE_COPY_ENABLED='true';
  process.env.VANTA_AGE_HELD_ACCESS_ENABLED='true';
  process.env.NODE_ENV='test';
  const {prisma}=require('../src/prisma') as typeof import('../src/prisma');
  const {authenticate,requireAdminTwoFactorVerified,requireRole,requirePermission}=require('../src/security/authMiddleware') as typeof import('../src/security/authMiddleware');
  const {Role,Permission}=require('../src/security/rbac') as typeof import('../src/security/rbac');
  const service=require('../src/services/age-review.service') as typeof import('../src/services/age-review.service');
  const {ageEligibility}=require('../src/security/ageEligibility') as typeof import('../src/security/ageEligibility');
    await pool.query(`
      CREATE TABLE "User"(id text PRIMARY KEY,username text NOT NULL,status text NOT NULL,role text NOT NULL,"dateOfBirth" timestamp,age int,"suspendedAt" timestamp,"suspendedUntil" timestamp,"updatedAt" timestamp NOT NULL DEFAULT now());
      CREATE TABLE "Session"(id text PRIMARY KEY,"userId" text NOT NULL,token text UNIQUE NOT NULL,"refreshToken" text,"deviceFingerprint" text,"isTrusted" boolean DEFAULT false NOT NULL,"expiresAt" timestamp NOT NULL,"refreshExpiresAt" timestamp,"userAgent" text,"ipAddress" text,"lastActiveAt" timestamp,"createdAt" timestamp DEFAULT now() NOT NULL,"oauthExchangeCode" text,"oauthExchangeExpiresAt" timestamp,"adminTwoFactorVerifiedAt" timestamp);
      CREATE TABLE "SecurityLog"(id text PRIMARY KEY,"userId" text,action text NOT NULL,"ipAddress" text,"userAgent" text,metadata text,"previousHash" text,hash text,"createdAt" timestamp NOT NULL DEFAULT now());
    `);
    await pool.query(readFileSync(resolve(__dirname,'../prisma/migrations/20261205190000_age_eligibility_review/migration.sql'),'utf8'));
    await pool.query(readFileSync(resolve(__dirname,'../prisma/migrations/20261206120000_age_review_evidence_hold/migration.sql'),'utf8'));
    await pool.query(readFileSync(resolve(__dirname,'../prisma/migrations/20261206130000_age_review_evidence_copy/migration.sql'),'utf8'));
    await pool.query(readFileSync(resolve(__dirname,'../prisma/migrations/20261206140000_age_review_hold_monitor/migration.sql'),'utf8'));
    await pool.query(readFileSync(resolve(__dirname,'../prisma/migrations/20261206150000_age_review_held_access/migration.sql'),'utf8'));

  const accounts:Record<string,{token:string;user:Record<string,unknown>}>={};
  const child=new Date();child.setUTCFullYear(child.getUTCFullYear()-12);child.setUTCHours(0,0,0,0);
  const adult=new Date('1990-01-02T00:00:00Z');
  for(const [name,role,dob,mfa] of [['owner','USER',child,false],['reject','USER',child,false],['other','USER',child,false],['reviewer','ADMIN',adult,true],['custodian','CEO',adult,true],['custodian2','SUPER_ADMIN',adult,true]] as const){
    const id='qa-'+name, sessionId='session-'+id;
    const token=jwt.sign({userId:id,sessionId,type:'access'},process.env.JWT_SECRET!,{expiresIn:'2h'});
    const user={id,username:id,email:id+'@example.invalid',displayName:'Synthetic '+name,status:'ACTIVE',role,ageEligibility:ageEligibility(dob),emailVerified:true};
    accounts[name]={token,user};
    await pool.query('INSERT INTO "User"(id,username,status,role,"dateOfBirth") VALUES ($1,$1,$2,$3,$4)',[id,'ACTIVE',role,dob]);
    await pool.query('INSERT INTO "Session"(id,"userId",token,"expiresAt","adminTwoFactorVerifiedAt") VALUES ($1,$2,$3,$4,$5)',[sessionId,id,token,new Date(Date.now()+7200000),mfa?new Date():null]);
  }
  const fixtureDir=resolve(root,'qa-age-android-images');mkdirSync(fixtureDir,{recursive:true});
  for(const [name,width,height,background] of [['synthetic-selfie',320,320,'#225588'],['synthetic-id',480,320,'#ddddaa']] as const){
    const svg=Buffer.from('<svg width="'+width+'" height="'+height+'"><text x="12" y="45" font-size="20" fill="black">SYNTHETIC QA ONLY</text></svg>');
    await sharp({create:{width,height,channels:3,background}}).composite([{input:svg}]).png().toFile(resolve(fixtureDir,name+'.png'));
  }
  const app=express();app.use(cors({origin:'http://127.0.0.1:3000',credentials:true}));app.use(express.json({limit:'32kb'}));app.use((_req,res,next)=>{res.setHeader('Cache-Control','no-store');next();});
  app.get('/api/auth/me',authenticate,async(req:import('../src/security/authMiddleware').AuthenticatedRequest,res)=>{
    const current=await prisma.user.findUnique({where:{id:req.user!.userId},select:{dateOfBirth:true,status:true,role:true}});
    const account=Object.values(accounts).find(a=>a.user.id===req.user!.userId);
    if(!current||!account){res.status(404).json({error:'Synthetic account missing'});return;}
    res.json({user:{...account.user,status:current.status,role:current.role,ageEligibility:ageEligibility(current.dateOfBirth)}});
  });
  app.get('/api/auth/age-review',authenticate,service.ownAgeReview);
  app.post('/api/auth/age-review',authenticate,service.reviewUpload,service.submitAgeReview);
  app.post('/api/auth/age-review/evidence-copy',authenticate,service.ownerAgeEvidenceCopy);
  app.get('/api/test/protected',authenticate,(_req,res)=>res.json({allowed:true}));
  app.get('/api/settings/privacy',authenticate,(_req,res)=>res.json({accent:'gold',density:'comfortable',language:'en'}));
  const reviewer=express.Router();
  reviewer.use(authenticate,requireRole(Role.ADMIN,Role.CEO,Role.SUPER_ADMIN),requireAdminTwoFactorVerified,requirePermission(Permission.MANAGE_VERIFICATION));
  reviewer.get('/',service.adminAgeReviews);
  reviewer.get('/holds',requireRole(Role.CEO,Role.SUPER_ADMIN),service.adminAgeEvidenceHolds);
  reviewer.post('/:id/evidence',service.adminAgeEvidence);
  reviewer.post('/:id/decision',service.decideAgeReview);
  reviewer.post('/:id/hold',requireRole(Role.CEO,Role.SUPER_ADMIN),service.placeAgeEvidenceHold);
  reviewer.post('/:id/hold/release',requireRole(Role.CEO,Role.SUPER_ADMIN),service.releaseAgeEvidenceHold);
  reviewer.post('/:id/hold/access',requireRole(Role.CEO,Role.SUPER_ADMIN),service.adminHeldEvidenceAccess);
  reviewer.post('/:id/evidence-copy',requireRole(Role.CEO,Role.SUPER_ADMIN),service.adminAgeEvidenceCopy);
  app.use('/api/admin/age-reviews',reviewer);
  app.use((_req,res)=>res.status(404).json({error:'Not available in local QA'}));
  const api=app.listen(5000,'127.0.0.1');
  const frontend=spawn('npm',['--prefix','frontend','run','start','--','--hostname','127.0.0.1','--port','3001'],{cwd:root,stdio:'inherit',env:{PATH:process.env.PATH,HOME:process.env.HOME,NODE_ENV:'production',NEXT_PUBLIC_API_URL:'http://127.0.0.1:5000',NEXT_PUBLIC_SOCKET_URL:'http://127.0.0.1:5000'}});
  const proxy=createServer((req,res)=>{
    if(req.url==='/'||req.url==='/__age_qa'){
      res.setHeader('Content-Type','text/html; charset=utf-8');res.setHeader('Cache-Control','no-store');
      res.end('<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><title>VANTA isolated age QA</title><h1>VANTA synthetic QA only</h1><p>Never submit real identity documents. Use the two marked fixture PNGs.</p><div id="accounts"></div><script>const accounts='+JSON.stringify(accounts).replace(/</g,'\\u003c')+';for(const [name,a] of Object.entries(accounts)){const b=document.createElement("button");b.textContent="Open "+name;b.style.cssText="display:block;margin:16px;padding:12px";b.onclick=()=>{localStorage.clear();sessionStorage.clear();localStorage.setItem("vanta_token",a.token);localStorage.setItem("vanta_user",JSON.stringify(a.user));location.replace(a.user.role==="USER"?"/account/age-eligibility":"/admin/compliance")};document.getElementById("accounts").append(b)}</script>');
      return;
    }
    const upstream=request({hostname:'127.0.0.1',port:3001,path:req.url,method:req.method,headers:{...req.headers,host:'127.0.0.1:3001'}},reply=>{res.writeHead(reply.statusCode||502,reply.headers);reply.pipe(res);});
    upstream.on('error',()=>{res.writeHead(502);res.end('QA frontend not ready');});req.pipe(upstream);
  });
  proxy.listen(3000,'127.0.0.1',()=>console.log('LOCAL_AGE_QA_READY: loopback ports 3000/5000; images in qa-age-android-images'));
  let stopping=false;
  async function stop(){if(stopping)return;stopping=true;proxy.close();api.close();frontend.kill();await prisma.$disconnect();await pool.end();await admin.query('DROP SCHEMA IF EXISTS "'+schema+'" CASCADE');await admin.end();process.exit(0);}
  process.on('SIGINT',()=>void stop());process.on('SIGTERM',()=>void stop());
  frontend.on('exit',()=>void stop());
}
main().catch(()=>{console.error('Local QA startup failed; check disposable database and clean checkout.');process.exit(1);});
