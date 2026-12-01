import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { createGateway,fromEnvironment } from './gateway.mjs';
const origin='https://fixture-vanta-73db.vercel.app',secret=randomBytes(32).toString('hex');
const listen=server=>new Promise(resolve=>server.listen(0,'127.0.0.1',()=>resolve('http://127.0.0.1:'+server.address().port)));
test('locked and authenticated HTTP + WebSocket rejection; only permitted traffic forwarded',async()=>{
  let calls=0,upgrades=0;
  const upstream=http.createServer((req,res)=>{if(req.url==='/health/ready'){res.end('ready');return}calls++;assert.ok(!req.headers.cookie?.includes('__Host-vanta-qa'));res.end('fixture')});
  upstream.on('upgrade',(req,s)=>{upgrades++;s.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n')});
  const target=await listen(upstream);
  const locked=createGateway({upstream:target,enabled:false});
  const lock=await listen(locked);
  const active=createGateway({upstream:target,enabled:true,origin,secret});
  const url=await listen(active);
  const upgrade=(base,cookie,from=origin)=>new Promise((resolve,reject)=>{const req=http.request(base+'/socket.io/?EIO=4&transport=websocket',{headers:{Origin:from,Connection:'Upgrade',Upgrade:'websocket',...(cookie?{Cookie:cookie}:{})}},r=>{r.resume();resolve(r.statusCode)});req.on('upgrade',(_,s)=>{s.destroy();resolve(101)});req.on('error',reject);req.end()});
  try{
    assert.equal((await fetch(lock+'/gateway_health')).status,200);
    assert.equal((await fetch(lock+'/api/live',{headers:{Origin:origin}})).status,403);
    assert.equal(await upgrade(lock),403);
    assert.equal((await fetch(url+'/api/live',{headers:{Origin:origin}})).status,401);
    assert.equal((await fetch(url+'/api/live')).status,403);
    assert.equal(await upgrade(url),401);
    assert.equal(await upgrade(url,null,'https://vanta-nu.vercel.app'),403);
    assert.equal((await fetch(url+'/qa/session',{method:'POST',headers:{Origin:origin,'X-VANTA-QA-Access':'wrong'}})).status,401);
    const session=await fetch(url+'/qa/session',{method:'POST',headers:{Origin:origin,'X-VANTA-QA-Access':secret}});
    assert.equal(session.status,204);
    const raw=session.headers.get('set-cookie');assert.match(raw,/Secure; HttpOnly; SameSite=None; Partitioned/);
    const cookie=raw.split(';')[0];
    assert.equal((await fetch(url+'/qa/session/status',{headers:{Origin:origin}})).status,401);
    assert.equal((await fetch(url+'/qa/session/status',{headers:{Origin:origin,Cookie:cookie}})).status,204);
    assert.equal((await fetch(url+'/api/auth/google',{method:'POST',headers:{Origin:origin,Cookie:cookie}})).status,403);
    assert.equal((await fetch(url+'/api/auth/register',{method:'POST',headers:{Origin:origin,Cookie:cookie}})).status,403);
    assert.equal((await fetch(url+'/api/live',{headers:{Origin:origin,Cookie:cookie+'x'}})).status,401);
    assert.equal((await fetch(url+'/api/wallets/withdraw',{headers:{Origin:origin,Cookie:cookie}})).status,403);
    assert.equal((await fetch(url+'/api/live',{headers:{Origin:'https://vanta-nu.vercel.app',Cookie:cookie}})).status,403);
    assert.equal(calls,0);assert.equal(upgrades,0);
    assert.equal((await fetch(url+'/api/live',{headers:{Origin:origin,Cookie:cookie}})).status,200);
    assert.equal(calls,1);
    assert.equal(await upgrade(url,cookie),403);assert.equal(upgrades,1);
  }finally{for(const s of [active,locked,upstream]){s.closeAllConnections();s.close()}}
});
test('fail closed on incorrect environment or missing credential',()=>{
  assert.throws(()=>fromEnvironment({}),/Wrong QA environment/);
  assert.throws(()=>createGateway({upstream:'http://127.0.0.1:1',enabled:true,origin,secret:''}),/Invalid QA access configuration/);
});
