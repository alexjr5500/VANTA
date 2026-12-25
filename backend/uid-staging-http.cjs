const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');
const {prisma}=require('./src/prisma');
const profileRoutes=require('./src/routes/profile.routes').default;
const adminRoutes=require('./src/routes/admin.routes').default;
async function main() {
 const app=express();
 app.use('/api/profiles',profileRoutes);
 app.use('/api/admin',adminRoutes);
 const srv=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
 const base='http://127.0.0.1:'+srv.address().port;
 async function session(userId,id,verified) {
   const token=jwt.sign({userId,sessionId:id,type:'access'},process.env.JWT_SECRET,{expiresIn:'10m'});
   await prisma.session.create({data:{id,userId,token,expiresAt:new Date(Date.now()+600000),adminTwoFactorVerifiedAt:verified?new Date():null}});
   return token;
 }
 async function get(path,token,status) {
   const r=await fetch(base+path,{headers:token?{Authorization:'Bearer '+token}:{}});
   const b=await r.json();
   assert.equal(r.status,status,path+' HTTP status; '+(r.status===status?'':String(b.error||'').slice(0,180)));
   return {b,h:r.headers};
 }
 try {
  const records=await prisma.user.findMany({where:{id:{in:['qa-owner','qa-viewer','qa-admin','qa-deleted']}},select:{id:true,coins:true,vantaUid:{select:{uid:true}}},orderBy:{id:'asc'}});
  assert.equal(records.length,4);
  assert.deepEqual(records.map(x=>x.coins),[0,0,42,73]);
  const owner=records.find(x=>x.id==='qa-owner').vantaUid.uid;
  const viewer=records.find(x=>x.id==='qa-viewer').vantaUid.uid;
  assert.match(owner,/^[1-9]\d{11}$/);assert.match(viewer,/^[1-9]\d{11}$/);assert.notEqual(owner,viewer);
  assert.equal(records.find(x=>x.id==='qa-deleted').vantaUid,null);
  const o=await session('qa-owner','qa-session-owner',false);
  const v=await session('qa-viewer','qa-session-viewer',false);
  const admin=await session('qa-admin','qa-session-mfa',true);
  const adminNoMfa=await session('qa-admin','qa-session-no-mfa',false);
  await get('/api/profiles/me/uid',null,401);
  const own=await get('/api/profiles/me/uid',o,200);
  assert.deepEqual(own.b,{uid:owner});assert.equal(own.h.get('cache-control'),'private, no-store');
  assert.deepEqual((await get('/api/profiles/me/uid?userId=qa-owner',v,200)).b,{uid:viewer});
  console.log('PASS owner UID, authentication, cache policy, cross-account isolation');
  const p=await get('/api/profiles/public/syntheticowner',null,200);
  assert.equal(p.b.username,'syntheticowner');assert.ok(!JSON.stringify(p.b).includes(owner));
  console.log('PASS public profile does not expose UID');
  const search='/api/admin/users/manage?search='+encodeURIComponent(owner.match(/.{4}/g).join(' '))+'&status=ACTIVE&role=USER';
  await get(search,o,403);
  assert.equal((await get(search,adminNoMfa,403)).b.code,'ADMIN_2FA_REQUIRED');
  const found=await get(search,admin,200);
  assert.equal(found.b.total,1);assert.equal(found.b.users[0].id,'qa-owner');assert.equal(found.b.users[0].uid,owner);
  assert.equal(found.h.get('cache-control'),'private, no-store');
  const excluded=await get('/api/admin/users/manage?search='+owner+'&role=ADMIN',admin,200);assert.equal(excluded.b.total,0);
  console.log('PASS real admin router, role denial, session MFA gate, exact grouped UID and filters');
  await prisma.user.create({data:{id:'qa-new',username:'syntheticnew',dateOfBirth:new Date('1995-01-01')}});
  assert.match((await prisma.userUid.findUniqueOrThrow({where:{userId:'qa-new'}})).uid,/^[1-9]\d{11}$/);
  await prisma.user.update({where:{id:'qa-owner'},data:{status:'DEACTIVATED'}});
  assert.equal((await prisma.userUid.findUniqueOrThrow({where:{userId:'qa-owner'}})).uid,owner);
  await prisma.user.update({where:{id:'qa-owner'},data:{status:'DELETED'}});
  assert.equal(await prisma.userUid.findUnique({where:{userId:'qa-owner'}}),null);
  assert.equal((await get('/api/admin/users/manage?search='+owner,admin,200)).b.total,0);
  console.log('PASS new account allocation, reversible deactivation, final UID erasure and admin lookup removal');
 } finally {await new Promise(resolve=>srv.close(resolve));await prisma.$disconnect();}
}
main().then(()=>process.exit(0),e=>{console.error(e.message);process.exit(1);});
