import {Pool} from 'pg';
import {PrismaClient} from '@prisma/client';
import {randomUUID} from 'crypto';
import {readFileSync} from 'fs';
import {resolve} from 'path';
let mockDb:PrismaClient;
let mockConsent=true;
jest.mock('../prisma',()=>({get prisma(){return mockDb;}}));
jest.mock('../controllers/v-ai.controller',()=>({authorizeVAi:jest.fn(async()=>true)}));
jest.mock('../ai/v-ai-provider',()=>({permittedChat:jest.fn(async()=>mockConsent)}));
import {listVAiChats,getVAiChat,createVAiChat,saveVAiChat,updateVAiChat,deleteVAiChat,clearVAiChats,getVAiMemory,setVAiMemory,addVAiMemory,deleteVAiMemory} from '../controllers/v-ai-history.controller';
import {memoryContext,sweepVAiRetention} from '../ai/v-ai-history';

const dbUrl=process.env.VAI_CI_DATABASE_URL;
const suite=dbUrl?describe:describe.skip;
suite('V-Ai persistent history in isolated PostgreSQL schema',()=>{
 let admin:Pool,pool:Pool,schema:string;
 const previousFlag=process.env.VAI_HISTORY_ENABLED;
 const owner='qa-owner',other='qa-other';
 const message={role:'user',content:'A 100% garden',status:'complete'};
 async function call(handler:any,userId:string|undefined,body:any={},id?:string,query:any={}){
   const response:any={code:200,payload:undefined,setHeader:jest.fn()};
   response.status=(n:number)=>{response.code=n;return response;};
   response.json=(data:any)=>{response.payload=data;return response;};
   response.end=()=>response;
   await handler({user:userId?{userId}:undefined,body,params:{id},query},response);
   return response;
 }
 beforeAll(async()=>{
   schema='vai_ci_'+randomUUID().replace(/-/g,'');
   admin=new Pool({connectionString:dbUrl,max:1});
   await admin.query('CREATE SCHEMA "'+schema+'"');
   pool=new Pool({connectionString:dbUrl,max:2,options:'-c search_path='+schema});
   const url=new URL(dbUrl!);url.searchParams.set('schema',schema);
   mockDb=new PrismaClient({datasources:{db:{url:url.toString()}}});
   await pool.query('CREATE TABLE "User"(id TEXT PRIMARY KEY,status TEXT NOT NULL)');
   await pool.query(readFileSync(resolve(__dirname,'../../prisma/migrations/20261204090000_v_ai_history_memory/migration.sql'),'utf8'));
   await pool.query('INSERT INTO "User"(id,status) VALUES ($1,\'ACTIVE\'),($2,\'ACTIVE\')',[owner,other]);
 });
 beforeEach(async()=>{
   process.env.VAI_HISTORY_ENABLED='true';mockConsent=true;
   await pool.query('TRUNCATE "VAiMessage","VAiConversation","VAiMemoryNote","VAiMemoryPreference"');
 });
 afterAll(async()=>{
   if(previousFlag===undefined)delete process.env.VAI_HISTORY_ENABLED;else process.env.VAI_HISTORY_ENABLED=previousFlag;
   if(mockDb)await mockDb.$disconnect();if(pool)await pool.end();
   if(admin&&schema){await admin.query('DROP SCHEMA IF EXISTS "'+schema+'" CASCADE');await admin.end();}
 });
 test('owner-only search, revision edits, rename, archive, restore and erase',async()=>{
   const created=await call(createVAiChat,owner);
   expect(created.code).toBe(201);const id=created.payload.id;
   expect((await call(saveVAiChat,other,{revision:0,messages:[message]},id)).code).toBe(409);
   const saved=await call(saveVAiChat,owner,{revision:0,messages:[message]},id);
   expect(saved.payload).toMatchObject({revision:1,title:message.content,messages:[message]});
   expect((await call(getVAiChat,other,{},id)).code).toBe(404);
   expect((await call(listVAiChats,other,{},undefined,{q:'garden'})).payload.conversations).toEqual([]);
   expect((await call(listVAiChats,owner,{},undefined,{q:'GARDEN'})).payload.conversations).toHaveLength(1);
   expect((await call(listVAiChats,owner,{},undefined,{q:'%'})).payload.conversations).toHaveLength(1);
   expect((await call(listVAiChats,owner,{},undefined,{q:'_'})).payload.conversations).toHaveLength(0);
   const renamed=await call(updateVAiChat,owner,{revision:1,title:'My garden',archived:true},id);
   expect(renamed.payload).toMatchObject({revision:2,title:'My garden',archived:true});
   expect((await call(listVAiChats,owner)).payload.conversations).toEqual([]);
   expect((await call(listVAiChats,owner,{},undefined,{archived:'true'})).payload.conversations).toHaveLength(1);
   expect((await call(updateVAiChat,owner,{revision:2,archived:false},id)).payload.archived).toBe(false);
   expect((await call(deleteVAiChat,other,{},id)).code).toBe(404);
   expect((await call(deleteVAiChat,owner,{},id)).code).toBe(204);
   expect(await mockDb.vAiMessage.count()).toBe(0);
   expect((await call(saveVAiChat,owner,{revision:3,messages:[message]},id)).code).toBe(409);
 });
 test('simultaneous device writes cannot silently overwrite the same revision',async()=>{
   const {payload:{id}}=await call(createVAiChat,owner);
   const results=await Promise.all([
     call(saveVAiChat,owner,{revision:0,messages:[message]},id),
     call(saveVAiChat,owner,{revision:0,messages:[{...message,content:'Second device'}]},id),
   ]);
   expect(results.map(r=>r.code).sort()).toEqual([200,409]);
   expect(await mockDb.vAiMessage.count()).toBe(1);
 });
 test('memory is explicit, isolated, erasable and disabled by default',async()=>{
   expect((await call(getVAiMemory,owner)).payload).toEqual({enabled:false,notes:[]});
   expect((await call(addVAiMemory,owner,{content:'short captions'})).code).toBe(409);
   expect((await call(setVAiMemory,owner,{enabled:true})).code).toBe(200);
   const note=await call(addVAiMemory,owner,{content:'short captions'});
   expect(note.code).toBe(201);
   expect(await memoryContext(owner)).toContain('short captions');
   expect(await memoryContext(other)).toBe('');
   expect((await call(deleteVAiMemory,other,{},note.payload.id)).code).toBe(404);
   expect((await call(setVAiMemory,owner,{enabled:false})).code).toBe(200);
   expect(await memoryContext(owner)).toBe('');
   expect(await mockDb.vAiMemoryNote.count()).toBe(0);
 });
 test('expiry hides content and physical sweep removes it; disabled flag preserves owner erasure',async()=>{
   const {payload:{id}}=await call(createVAiChat,owner);
   await call(saveVAiChat,owner,{revision:0,messages:[message]},id);
   await mockDb.vAiConversation.update({where:{id},data:{expiresAt:new Date(0)}});
   expect((await call(getVAiChat,owner,{},id)).code).toBe(404);
   await sweepVAiRetention();
   expect(await mockDb.vAiConversation.count()).toBe(0);
   expect(await mockDb.vAiMessage.count()).toBe(0);
   await call(createVAiChat,owner);await call(createVAiChat,other);
   process.env.VAI_HISTORY_ENABLED='false';
   expect((await call(createVAiChat,owner)).code).toBe(404);
   expect((await call(clearVAiChats,owner)).code).toBe(204);
   expect(await mockDb.vAiConversation.count({where:{userId:other}})).toBe(1);
   process.env.VAI_HISTORY_ENABLED='true';mockConsent=false;
   expect((await call(createVAiChat,owner)).code).toBe(403);
   expect((await call(createVAiChat,undefined)).code).toBe(401);
 });
});
