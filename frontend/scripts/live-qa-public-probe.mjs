import https from 'node:https';
import { randomBytes } from 'node:crypto';
import { liveQaConfig } from './live-qa-config.mjs';
const config=liveQaConfig();
const gateway='https://vanta-live-qa-gateway-live-qa.up.railway.app';
if(!config||config.api!==gateway||!/^[-a-z0-9]+-vanta-73db\.vercel\.app$/.test(process.env.VERCEL_URL||''))throw Error('QA public probe scope mismatch');
const origin='https://'+process.env.VERCEL_URL;
function request(path,headers={},method='GET'){
  return new Promise((resolve,reject)=>{
    const req=https.request(gateway+path,{method,headers:{Origin:origin,...headers},timeout:12000},res=>{
      let body='';res.setEncoding('utf8');res.on('data',chunk=>{if(body.length<1024)body+=chunk.slice(0,1024-body.length)});res.on('end',()=>resolve({status:res.statusCode,body}));
    });
    req.on('upgrade',(_,socket)=>{socket.destroy();resolve({status:101,body:''})});
    req.on('timeout',()=>req.destroy(Error('QA probe timeout')));
    req.on('error',()=>reject(Error('QA HTTPS probe failed; details withheld')));req.end();
  });
}
const checks=[
 ['private upstream readiness','/gateway_health',{},200],
 ['missing session','/api/live/categories',{},403],
 ['forged session','/api/live/categories',{Cookie:'__Host-vanta-qa=invalid'},403],
 ['wrong origin','/api/live/categories',{Origin:'https://vanta-nu.vercel.app'},403],
 ['unauthorized WebSocket','/socket.io/?EIO=4&transport=websocket',{Connection:'Upgrade',Upgrade:'websocket','Sec-WebSocket-Version':'13','Sec-WebSocket-Key':randomBytes(16).toString('base64')},403]
];
for(const [name,path,headers,expected] of checks){
 const r=await request(path,headers);
 if(r.status!==expected||(expected===200&&r.body.trim()!=='ready'))throw Error('QA public probe failed: '+name+' HTTP '+r.status);
 console.log('QA_PUBLIC_PROBE PASS '+name+' HTTP '+r.status);
}
