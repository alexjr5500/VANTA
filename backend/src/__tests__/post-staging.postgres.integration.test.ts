import express from 'express';
import type { Server } from 'node:http';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, readdir, mkdir, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Pool } from 'pg';
import { PrismaClient } from '@prisma/client';
import sharp from 'sharp';
import { privateChunkStaticGuard } from '../middleware/private-chunk-static.middleware';

let mockDb: PrismaClient;
jest.mock('../prisma', () => ({ get prisma() { return mockDb; } }));
jest.mock('../services', () => ({ get chunkUploadService() { return require('../services/chunk-upload.service').chunkUploadService; } }));
const databaseUrl = process.env.VANTA_POST_STAGING_CI_DATABASE_URL;
const suite = databaseUrl ? describe : describe.skip;
suite('Flag-enabled private post staging on disposable PostgreSQL + real disk', () => {
  let admin: Pool | undefined, schema: string, root: string, base: string, png: Buffer;
  let server: Server | undefined;
  let staging: typeof import('../services/chunk-upload.service');
  const owner='stage-owner', other='stage-other';
  const keys=['UPLOAD_STORAGE_DIR','UPLOAD_PUBLIC_BASE_URL','JWT_SECRET','CLOUDINARY_CLOUD_NAME','CLOUDINARY_API_KEY','CLOUDINARY_API_SECRET','CLOUDINARY_URL','VANTA_DURABLE_QUEUE_MEDIA_PRODUCER','PRIVATE_POST_STAGING_ENABLED'] as const;
  const prior=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
  beforeAll(async () => {
    const url=new URL(databaseUrl!);
    if (!['127.0.0.1','localhost'].includes(url.hostname) || url.pathname!=='/vanta_queue_test') {
      throw new Error('Private staging QA only accepts the disposable local CI database');
    }
    schema='post_stage_'+randomUUID().replace(/-/g,'');
    admin=new Pool({connectionString:databaseUrl,max:1});
    await admin.query('CREATE SCHEMA "'+schema+'"');
    url.searchParams.set('schema',schema);
    execFileSync(process.execPath,[resolve(__dirname,'../../node_modules/prisma/build/index.js'),'db','push','--skip-generate','--schema',resolve(__dirname,'../../prisma/schema.prisma')],{env:{...process.env,DATABASE_URL:url.toString()},timeout:120000,stdio:'pipe'});
    mockDb=new PrismaClient({datasources:{db:{url:url.toString()}}});
    await mockDb.user.createMany({data:[owner,other].map(id=>({id,username:id}))});
    root=await mkdtemp(join(tmpdir(),'vanta-post-stage-'));
    for(const key of keys)delete process.env[key];
    process.env.UPLOAD_STORAGE_DIR=root;
    process.env.JWT_SECRET='isolated-post-stage-ci-fixture-not-a-production-key';
    process.env.PRIVATE_POST_STAGING_ENABLED='true';
    // Real PNG bigger than a single chunk, no user content or external provider.
    png=await sharp(Buffer.alloc(1600*1200*3,97),{raw:{width:1600,height:1200,channels:3}}).png({compressionLevel:0}).toBuffer();
    staging=require('../services/chunk-upload.service');
    expect(png.length).toBeGreaterThan(staging.UPLOAD_CHUNK_SIZE);
    const controller=require('../controllers/upload-chunk.controller') as typeof import('../controllers/upload-chunk.controller');
    const app=express();
    // Use the identical static guard mounted by production; no auth is needed
    // to attempt public media access. Only the API below uses synthetic users.
    app.use('/uploads',privateChunkStaticGuard,express.static(root,{dotfiles:'deny'}));
    app.use(express.json());
    app.use('/api/upload',(req,res,next)=>{
      const identity=req.get('x-qa-user');
      if(!identity||![owner,other].includes(identity)){res.sendStatus(401);return;}
      (req as any).user={userId:identity};
      next();
    });
    app.post('/api/upload/chunk/init',controller.initChunkUpload);
    app.post('/api/upload/chunk/part',staging.uploadChunk.single('chunk'),controller.uploadChunkPart);
    app.get('/api/upload/chunk/:sessionId',controller.getChunkUploadState);
    app.post('/api/upload/chunk/complete',controller.completeChunkUpload);
    app.post('/api/upload/chunk/:sessionId/abort',controller.abortChunkUpload);
    app.use((_error: unknown,_req:express.Request,res:express.Response,_next:express.NextFunction)=>res.status(400).end());
    await new Promise<void>((done,reject)=>{
      server=app.listen(0,'127.0.0.1',()=>{base='http://127.0.0.1:'+(server!.address() as {port:number}).port;done();});
      server.once('error',reject);
    });
  },180000);
  afterAll(async () => {
    try {
      if(server){server.closeAllConnections();await new Promise<void>(done=>server!.close(()=>done()));}
      if(mockDb)await mockDb.$disconnect();
      if(admin&&schema)await admin.query('DROP SCHEMA IF EXISTS "'+schema+'" CASCADE');
    } finally {
      if(admin)await admin.end();
      if(root)await rm(root,{recursive:true,force:true});
      for(const key of keys){if(prior[key]===undefined)delete process.env[key];else process.env[key]=prior[key];}
    }
  });
  const api=(endpoint:string,method='GET',identity=owner,body?:unknown)=>fetch(base+'/api/upload/chunk'+endpoint,{method,headers:{'x-qa-user':identity,'content-type':'application/json','connection':'close'},...(body===undefined?{}:{body:JSON.stringify(body)})});
  async function init(fileSize=png.length){
    const r=await api('/init','POST',owner,{fileName:'fixture.png',fileSize,mimeType:'image/png',category:'post-image',recordId:'draft-stage-'+randomUUID()});
    expect(r.status).toBe(201);
    return (await r.json()).sessionId as string;
  }
  async function part(id:string,index:number,data:Buffer,identity=owner){
    const form=new FormData();
    form.append('sessionId',id);form.append('index',String(index));form.append('chunk',new Blob([Uint8Array.from(data)]),'part');
    // An early HTTP denial may close its socket while bytes are being sent.
    // Do not reuse that connection for the next legitimate request.
    const response=await fetch(base+'/api/upload/chunk/part',{method:'POST',headers:{'x-qa-user':identity,'connection':'close'},body:form});
    const status=response.status;
    await response.arrayBuffer();
    return {status};
  }
  const dir=(id:string)=>join(root,'.chunks','post-drafts',id);
  const complete=(id:string,identity=owner)=>api('/complete','POST',identity,{sessionId:id});
  test('recover an interrupted two-part upload without public bytes, overwrite or cross-account access',async()=>{
    const id=await init();
    const initial=await mockDb.uploadSession.findUniqueOrThrow({where:{id}});
    expect(initial.expiresAt.getTime()-initial.createdAt.getTime()).toBeLessThanOrEqual(1800000);
    const first=png.subarray(0,staging.UPLOAD_CHUNK_SIZE),second=png.subarray(staging.UPLOAD_CHUNK_SIZE);
    expect((await part(id,0,first.subarray(0,32),other)).status).toBe(400);
    await expect(stat(dir(id))).rejects.toMatchObject({code:'ENOENT'});
    expect((await part(id,0,first)).status).toBe(200);
    expect((await api('/'+id,'GET',other)).status).toBe(400);
    expect((await complete(id,other)).status).toBe(400);
    expect((await api('/'+id+'/abort','POST',other)).status).toBe(400);
    expect((await complete(id)).status).toBe(400);
    expect(await mockDb.uploadedFile.count()).toBe(0);
    for(const encoded of ['.chunks','%2echunks','%2echunks%2fpost-drafts']){
      const suffix=encoded.includes('%2f')?'/'+id+'/000000.part':'/post-drafts/'+id+'/000000.part';
      expect((await fetch(base+'/uploads/'+encoded+suffix)).status).toBe(404);
    }
    expect((await api('/'+id)).status).toBe(200);
    expect((await (await api('/'+id)).json()).receivedIndexes).toEqual([0]);
    expect((await part(id,0,Buffer.alloc(first.length,111))).status).toBe(200);
    expect(await readFile(join(dir(id),'000000.part'))).toEqual(first);
    expect((await part(id,1,second.subarray(0,1))).status).toBe(400);
    expect((await part(id,1,second)).status).toBe(200);
    expect((await (await api('/'+id)).json()).receivedIndexes.sort()).toEqual([0,1]);
    expect(await mockDb.uploadedFile.count()).toBe(0);
    const final=await complete(id);expect(final.status).toBe(200);
    const result=await final.json();
    const retry=await complete(id);expect(retry.status).toBe(200);
    expect((await retry.json()).id).toBe(result.id);
    expect(await mockDb.uploadedFile.count()).toBe(1);
    expect((await mockDb.uploadSession.findUniqueOrThrow({where:{id}})).status).toBe('COMPLETE');
    await expect(stat(dir(id))).rejects.toMatchObject({code:'ENOENT'});
    const file=await mockDb.uploadedFile.findUniqueOrThrow({where:{id:result.id}});
    expect(file.userId).toBe(owner);
    expect(await readFile(file.path!)).toEqual(png);
    expect((await fetch(base+result.url)).status).toBe(200);
  },45000);
  test('abort, expired active and orphan bytes are removed; valid, finalizing and legacy bytes remain',async()=>{
    const countBefore=await mockDb.uploadedFile.count();
    const data=png.subarray(0,1024);
    const cancel=await init(data.length),expired=await init(data.length),active=await init(data.length),finalizing=await init(data.length);
    for(const id of [cancel,expired,active,finalizing])expect((await part(id,0,data)).status).toBe(200);
    expect((await api('/'+cancel+'/abort','POST',other)).status).toBe(400);
    expect((await api('/'+cancel+'/abort','POST')).status).toBe(200);
    await expect(stat(dir(cancel))).rejects.toMatchObject({code:'ENOENT'});
    const old=new Date(Date.now()-3600000);
    await mockDb.uploadSession.update({where:{id:expired},data:{expiresAt:old}});
    await mockDb.uploadSession.update({where:{id:finalizing},data:{expiresAt:old,status:'FINALIZING'}});
    const orphan=dir('orphan-fixture'),legacy=join(root,'.chunks','legacy-fixture');
    for(const d of [orphan,legacy]){await mkdir(d,{recursive:true});await writeFile(join(d,'000000.part'),data);await utimes(d,old,old);}
    expect(await staging.sweepExpiredPostStages()).toBe(2);
    for(const d of [dir(expired),orphan])await expect(stat(d)).rejects.toMatchObject({code:'ENOENT'});
    for(const d of [dir(active),dir(finalizing),legacy])expect(await readdir(d)).toContain('000000.part');
    expect((await mockDb.uploadSession.findUniqueOrThrow({where:{id:expired}})).status).toBe('CANCELLED');
    expect((await mockDb.uploadSession.findUniqueOrThrow({where:{id:finalizing}})).status).toBe('FINALIZING');
    expect(await mockDb.uploadedFile.count()).toBe(countBefore);
    expect((await part(expired,0,data)).status).toBe(400);
  },45000);
});
