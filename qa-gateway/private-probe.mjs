import http from 'node:http';
import {randomBytes} from 'node:crypto';
import {createGateway} from './gateway.mjs';
import {provisionAndTest} from './synthetic-accounts.mjs';

export async function probePrivateGateway(config,accounts=null){
  if(config.enabled)throw Error('Private probe requires locked gateway');
  if(!/^https:\/\/[a-z0-9-]+-vanta-73db\.vercel\.app$/.test(config.origin||''))throw Error('Missing exact QA origin for private probe');
  const secret=randomBytes(32).toString('hex');
  const server=createGateway({...config,enabled:true,secret});
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});
  const base='http://127.0.0.1:'+server.address().port;
  const request=(path,headers={},method='GET')=>fetch(base+path,{method,headers:{Origin:config.origin,...headers},redirect:'error',signal:AbortSignal.timeout(5000)});
  let check='readiness';
  try{
    let ready=false;
    for(let i=0;i<24;i++){
      try{const res=await request('/gateway_health');ready=res.status===200&&(await res.text())==='ready';if(ready)break;}catch{}
      await new Promise(resolve=>setTimeout(resolve,3000));
    }
    if(!ready)throw Error('not ready');
    console.log('QA_PRIVATE_PROBE PASS upstream readiness');
    check='unauthorized API';
    if((await request('/api/live/categories')).status!==401)throw Error('missing session accepted');
    check='tester session exchange';
    const auth=await request('/qa/session',{'X-VANTA-QA-Access':secret},'POST');
    const cookie=auth.headers.get('set-cookie')?.split(';')[0];
    if(auth.status!==204||!cookie||!cookie.startsWith('__Host-vanta-qa='))throw Error('missing session');
    if((await request('/qa/session/status',{Cookie:cookie})).status!==204)throw Error('session not admitted');
    console.log('QA_PRIVATE_PROBE PASS ephemeral tester session');
    check='real API';
    const api=await request('/api/live/categories',{Cookie:cookie});
    if(api.status!==200||!api.headers.get('content-type')?.includes('application/json'))throw Error('unexpected API status');
    await api.json();
    console.log('QA_PRIVATE_PROBE PASS authenticated gateway to real QA categories HTTP 200');
    check='application JWT enforcement';
    const forbidden=await request('/api/live/qa-probe-nonexistent/host-token',{Cookie:cookie});
    if(![401,403].includes(forbidden.status))throw Error('missing application JWT accepted');
    console.log('QA_PRIVATE_PROBE PASS app JWT required');
    check='real WebSocket transport';
    await new Promise((resolve,reject)=>{
      let done=false,remote,bytes=Buffer.alloc(0);
      const finish=(err)=>{if(done)return;done=true;clearTimeout(timer);remote?.destroy();req.destroy();err?reject(err):resolve()};
      const timer=setTimeout(()=>finish(Error('WebSocket timeout')),8000);
      const req=http.request(base+'/socket.io/?EIO=4&transport=websocket',{headers:{Origin:config.origin,Cookie:cookie,Connection:'Upgrade',Upgrade:'websocket','Sec-WebSocket-Version':'13','Sec-WebSocket-Key':randomBytes(16).toString('base64')}});
      const inspect=chunk=>{
        bytes=Buffer.concat([bytes,chunk]);
        if(bytes.length>8192){finish(Error('frame too large'));return;}
        if(bytes.length<2)return;
        if((bytes[0]&15)!==1||(bytes[1]&128)!==0){finish(Error('not an unmasked text frame'));return;}
        let length=bytes[1]&127,offset=2;
        if(length===126){if(bytes.length<4)return;length=bytes.readUInt16BE(2);offset=4;}
        if(length===127||length>8192){finish(Error('invalid frame'));return;}
        if(bytes.length<offset+length)return;
        try{const packet=bytes.subarray(offset,offset+length).toString('utf8');if(!packet.startsWith('0'))throw Error('not Engine.IO open');const open=JSON.parse(packet.slice(1));if(typeof open.sid!=='string'||!Number.isFinite(open.pingInterval))throw Error('invalid Engine.IO open');finish();}catch{finish(Error('invalid Engine.IO packet'));}
      };
      req.on('upgrade',(res,socket,head)=>{remote=socket;if(res.statusCode!==101){finish(Error('unexpected upgrade'));return;}socket.on('data',inspect);socket.on('error',()=>finish(Error('socket error')));socket.on('close',()=>finish(Error('socket closed')));if(head.length)inspect(head)});
      req.on('response',res=>{res.resume();finish(Error('upgrade denied'))});req.on('error',()=>finish(Error('request error')));req.end();
    });
    console.log('QA_PRIVATE_PROBE PASS real Engine.IO WebSocket upgrade and opening packet');
    if(accounts){check='synthetic accounts and live smoke';await provisionAndTest({config,accounts,base,cookie});}
  }catch{
    console.error('QA_PRIVATE_PROBE FAIL '+check+' (details withheld)');
    throw Error('Private QA integration check failed');
  }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
}
