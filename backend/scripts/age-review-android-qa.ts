// Local-only disposable Android QA fixture. Never start against a production DB.
import { existsSync, readFileSync, mkdirSync, mkdtempSync, rmSync } from 'fs';
import { resolve } from 'path';
import { tmpdir } from 'os';
import { randomBytes, randomUUID, createHash, timingSafeEqual } from 'crypto';
import { Pool } from 'pg';
import express from 'express';
import cors from 'cors';
import jwt from 'jsonwebtoken';
import sharp from 'sharp';
import { createServer, request } from 'http';
import { spawn } from 'child_process';

let startupStage='configuration';
async function main(){
  const root=resolve(__dirname,'../..');
  const hosted=process.env.VANTA_HOSTED_AGE_QA==='true';
  const origin=hosted?'https://age-qa-https-qa.up.railway.app':'http://127.0.0.1:3000';
  const code=process.env.VANTA_AGE_QA_ACCESS_CODE||'';
  if(hosted && !/^[a-f0-9]{64}$/.test(code))throw Error('Hosted QA requires a dedicated random 32-byte hex access code.');
  const digest=(value:string)=>createHash('sha256').update(value).digest();
  const sessions=new Map<string,number>();
  let attempts=0, resetAt=Date.now()+60_000;
  const cookieName='__Host-vanta-age-qa';
  if(process.env.VANTA_LOCAL_AGE_QA!=='true' || [resolve(root,'.env'),resolve(root,'backend/.env'),resolve(process.cwd(),'.env'),resolve(root,'frontend/.env'),resolve(root,'frontend/.env.local'),resolve(root,'frontend/.env.production'),resolve(root,'frontend/.env.production.local')].some(existsSync)) throw Error('Use a clean checkout with explicit local QA configuration and no environment files.');
  const raw=process.env.VANTA_AGE_QA_DATABASE_URL;
  if(!raw)throw Error('Disposable QA database URL required');
  const url=new URL(raw);
  if(!['postgresql:','postgres:'].includes(url.protocol)||url.hostname!=='127.0.0.1'||url.pathname!=='/vanta_age_android_test'||url.search||url.hash)throw Error('Refusing nonlocal or non-QA database');
  const schema='age_android_'+randomUUID().replace(/-/g,'');
  startupStage='disposable database';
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
  startupStage='backend imports';
  const {prisma}=require('../src/prisma') as typeof import('../src/prisma');
  const {authenticate,requireAdminTwoFactorVerified,requireRole,requirePermission}=require('../src/security/authMiddleware') as typeof import('../src/security/authMiddleware');
  const {Role,Permission}=require('../src/security/rbac') as typeof import('../src/security/rbac');
  const service=require('../src/services/age-review.service') as typeof import('../src/services/age-review.service');
  const {ageEligibility}=require('../src/security/ageEligibility') as typeof import('../src/security/ageEligibility');
    startupStage='schema migrations';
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
    await pool.query(readFileSync(resolve(__dirname,'../prisma/migrations/20261208193000_age_review_metadata_retention/migration.sql'),'utf8'));

  startupStage='synthetic sessions';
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
  startupStage='synthetic images';
  const fixtureDir=hosted?mkdtempSync(resolve(tmpdir(),'vanta-age-qa-images-')):resolve(root,'qa-age-android-images');
  if(!hosted)mkdirSync(fixtureDir,{recursive:true,mode:0o700});
  if(hosted)process.once('exit',()=>{try{rmSync(fixtureDir,{recursive:true,force:true});}catch{/* disposable container */}});
  for(const [name,width,height,background] of [['synthetic-selfie',320,320,'#225588'],['synthetic-id',480,320,'#ddddaa']] as const){
    const svg=Buffer.from('<svg width="'+width+'" height="'+height+'"><text x="12" y="45" font-size="20" fill="black">SYNTHETIC QA ONLY</text></svg>');
    await sharp({create:{width,height,channels:3,background}}).composite([{input:svg}]).png().toFile(resolve(fixtureDir,name+'.png'));
  }
  startupStage='HTTP services';
  const app=express();app.use(cors({origin,credentials:true}));app.use(express.json({limit:'32kb'}));app.use((_req,res,next)=>{res.setHeader('Cache-Control','no-store');next();});
  app.get('/api/auth/me',authenticate,async(req:import('../src/security/authMiddleware').AuthenticatedRequest,res)=>{
    const current=await prisma.user.findUnique({where:{id:req.user!.userId},select:{dateOfBirth:true,status:true,role:true}});
    const account=Object.values(accounts).find(a=>a.user.id===req.user!.userId);
    if(!current||!account){res.status(404).json({error:'Synthetic account missing'});return;}
    res.json({user:{...account.user,status:current.status,role:current.role,ageEligibility:ageEligibility(current.dateOfBirth)}});
  });
  app.get('/api/auth/age-review',authenticate,service.ownAgeReview);
  app.post('/api/auth/age-review',authenticate,service.reviewUpload,(req,res,next)=>{
    if(hosted){
      const files=req.files as Record<string,Express.Multer.File[]>|undefined;
      if(!files?.selfie?.[0]?.buffer.equals(readFileSync(resolve(fixtureDir,'synthetic-selfie.png')))||
         !files?.identityDocument?.[0]?.buffer.equals(readFileSync(resolve(fixtureDir,'synthetic-id.png')))){
        res.status(400).json({error:'QA only: use the two exact provided synthetic PNG files. Real identity documents are not accepted.'});return;
      }
    }
    next();
  },service.submitAgeReview);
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
  const frontend=spawn('npm',['--prefix','frontend','run','start','--','--hostname','127.0.0.1','--port','3001'],{cwd:root,stdio:'inherit',env:{PATH:process.env.PATH,HOME:process.env.HOME,NODE_ENV:'production',NEXT_PUBLIC_API_URL:hosted?origin:'http://127.0.0.1:5000',NEXT_PUBLIC_SOCKET_URL:hosted?origin:'http://127.0.0.1:5000'}});
  const proxy=createServer(async(req,res)=>{
    if(hosted){
      res.setHeader('Cache-Control','no-store, private, max-age=0');
      res.setHeader('X-Content-Type-Options','nosniff');
      // Same-origin form POSTs must retain their Origin in Chromium/WebView.
      // Still suppress referrers to every other origin and reject null/foreign Origin.
      res.setHeader('Referrer-Policy','same-origin');
      res.setHeader('X-Frame-Options','DENY');
      res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; media-src 'self' blob: data:; worker-src 'self' blob:; frame-src 'none'; frame-ancestors 'none'; form-action 'self'; base-uri 'self'");
      if(req.url==='/__health'&&req.method==='GET'){
        try{const ready=await fetch('http://127.0.0.1:3001/account/age-eligibility',{signal:AbortSignal.timeout(3000)});res.statusCode=ready.ok?200:503;}catch{res.statusCode=503;}
        res.end(res.statusCode===200?'ok':'starting');return;
      }
      if(req.headers.host!==new URL(origin).host){res.writeHead(403);res.end('Wrong QA origin');return;}
      if(req.method!=='GET'&&req.method!=='HEAD'&&req.headers.origin!==origin){res.writeHead(403);res.end('Wrong request origin');return;}
      if(req.url==='/__qa_login'&&req.method==='POST'){
        if(Date.now()>resetAt){attempts=0;resetAt=Date.now()+60_000;}
        if(++attempts>12){res.writeHead(429);res.end('Too many attempts. Try again later.');return;}
        let body='';
        for await(const chunk of req){body+=chunk;if(body.length>512){res.writeHead(413);res.end();return;}}
        const submitted=new URLSearchParams(body).get('code')||'';
        if(!timingSafeEqual(digest(submitted),digest(code))){res.writeHead(403);res.end('Invalid QA access code');return;}
        const now=Date.now();for(const [id,expiry] of sessions)if(expiry<=now)sessions.delete(id);
        if(sessions.size>=20){res.writeHead(429);res.end('QA session limit reached');return;}
        const id=randomBytes(32).toString('hex');sessions.set(id,now+2*3600_000);
        res.writeHead(303,{'Set-Cookie':cookieName+'='+id+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=7200',Location:'/'});res.end();return;
      }
      const token=(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith(cookieName+'='))?.slice(cookieName.length+1)||'';
      if((sessions.get(token)||0)<=Date.now()){
        if(req.url?.startsWith('/api/')||req.method!=='GET'){res.writeHead(401,{'Content-Type':'application/json'});res.end('{"error":"QA login required"}');return;}
        res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'"});
        res.end('<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><title>Private VANTA Age QA</title><body style="background:#111827;color:white;font:18px sans-serif;padding:24px"><h1>VANTA Age QA</h1><p>Synthetic testing only. Enter the dedicated QA access code.</p><form method="post" action="/__qa_login"><input type="password" name="code" required autocomplete="off" style="width:95%;padding:12px"><button style="margin-top:12px;padding:12px">Open QA</button></form></body>');return;
      }
      if(req.url==='/__qa_logout'&&req.method==='POST'){sessions.delete(token);res.writeHead(303,{'Set-Cookie':cookieName+'=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0',Location:'/'});res.end();return;}
      if(req.method==='GET'&&['/__qa_image/selfie','/__qa_image/id'].includes(req.url||'')){
        res.writeHead(200,{'Content-Type':'image/png','Content-Disposition':'attachment; filename="'+(req.url!.endsWith('selfie')?'synthetic-selfie.png':'synthetic-id.png')+'"'});res.end(readFileSync(resolve(fixtureDir,req.url!.endsWith('selfie')?'synthetic-selfie.png':'synthetic-id.png')));return;
      }
    }
    if(req.url==='/'||req.url==='/__age_qa'){
      if(hosted){
        for(const [name,a] of Object.entries(accounts)){
          const id='qa-'+name, sessionId='session-'+id;
          const current=await prisma.session.findUnique({where:{id:sessionId},select:{expiresAt:true}});
          if(current&&current.expiresAt.getTime()-Date.now()<5*60_000){
            const token=jwt.sign({userId:id,sessionId,type:'access'},process.env.JWT_SECRET!,{expiresIn:'2h'});
            await prisma.session.update({where:{id:sessionId},data:{token,expiresAt:new Date(Date.now()+7200000),adminTwoFactorVerifiedAt:a.user.role==='USER'?null:new Date()}});a.token=token;
          }
        }
      }
      res.setHeader('Content-Type','text/html; charset=utf-8');res.setHeader('Cache-Control','no-store');
      res.end('<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><title>VANTA isolated age QA</title><h1>VANTA synthetic QA only</h1><p>Never submit real identity documents. Use the two marked fixture PNGs.</p>'+ (hosted?'<p><a href="/__qa_image/selfie" download>Download synthetic selfie</a> · <a href="/__qa_image/id" download>Download synthetic ID</a></p>':'') + '<div id="accounts"></div><script>const accounts='+JSON.stringify(accounts).replace(/</g,'\\u003c')+';for(const [name,a] of Object.entries(accounts)){const b=document.createElement("button");b.textContent="Open "+name;b.style.cssText="display:block;margin:16px;padding:12px";b.onclick=()=>{localStorage.clear();sessionStorage.clear();localStorage.setItem("vanta_token",a.token);localStorage.setItem("vanta_user",JSON.stringify(a.user));location.replace(a.user.role==="USER"?"/account/age-eligibility":"/admin/compliance")};document.getElementById("accounts").append(b)}</script>');
      return;
    }
    const port=hosted&&req.url?.startsWith('/api/')?5000:3001;
    const upstream=request({hostname:'127.0.0.1',port,path:req.url,method:req.method,headers:{...req.headers,host:'127.0.0.1:'+port,cookie:''}},reply=>{
      const headers={...reply.headers};
      if(hosted){headers['cache-control']='no-store, private, max-age=0';headers['referrer-policy']='same-origin';delete headers['set-cookie'];delete headers['content-security-policy'];}
      res.writeHead(reply.statusCode||502,headers);reply.pipe(res);
    });
    upstream.on('error',()=>{res.writeHead(502);res.end('QA frontend not ready');});req.pipe(upstream);
  });
  const listenPort=hosted&&process.env.PORT?Number(process.env.PORT):3000;
  if(!Number.isInteger(listenPort)||listenPort<1024||listenPort>65535||[3001,5000,5432].includes(listenPort))throw Error('Invalid QA gateway port');
  proxy.on('error',()=>{console.error('QA gateway bind failed');process.exit(1);});
  api.on('error',()=>{console.error('QA internal API bind failed');process.exit(1);});
  proxy.listen(listenPort,hosted?'0.0.0.0':'127.0.0.1',()=>console.log(hosted?'HOSTED_AGE_QA_READY: gated synthetic fixture':'LOCAL_AGE_QA_READY: loopback ports 3000/5000; images in qa-age-android-images'));
  let stopping=false;
  async function stop(){if(stopping)return;stopping=true;proxy.close();api.close();frontend.kill();await prisma.$disconnect();await pool.end();await admin.query('DROP SCHEMA IF EXISTS "'+schema+'" CASCADE');await admin.end();process.exit(0);}
  process.on('SIGINT',()=>void stop());process.on('SIGTERM',()=>void stop());
  frontend.on('exit',()=>void stop());
}
main().catch((error:unknown)=>{const name=error instanceof Error?error.name:'UnknownError';const code=(error as {code?:unknown})?.code;console.error('QA startup failed at '+startupStage+'; error type='+name+(typeof code==='string'&&/^[A-Z0-9_]{1,24}$/.test(code)?'; code='+code:''));process.exit(1);});
