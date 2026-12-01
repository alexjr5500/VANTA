import http from 'node:http';
import { createHmac, timingSafeEqual, randomBytes } from 'node:crypto';
const COOKIE='__Host-vanta-qa';
const ttl=3600;
const equal=(a,b)=>{const x=Buffer.from(a||''),y=Buffer.from(b||'');return x.length===y.length&&timingSafeEqual(x,y)};
const session=(secret,now=Date.now())=>{const body=Math.floor(now/1000+ttl)+'.'+randomBytes(16).toString('hex');return body+'.'+createHmac('sha256',secret).update(body).digest('hex')};
function validSession(secret,value,now=Date.now()){
  if(!/^\d{10}\.[a-f0-9]{32}\.[a-f0-9]{64}$/.test(value||''))return false;
  const [exp,nonce,sig]=value.split('.');
  if(Number(exp)<=now/1000||Number(exp)>now/1000+ttl+1)return false;
  return equal(sig,createHmac('sha256',secret).update(exp+'.'+nonce).digest('hex'));
}
function cookieValue(raw){const matches=(raw||'').split(';').map(v=>v.trim()).filter(v=>v.startsWith(COOKIE+'='));return matches.length===1?matches[0].slice(COOKIE.length+1):''}
function allowedPath(path,method){
  // Authentication endpoints are explicitly enumerated; no OAuth, SMS,
  // email verification, data exports, account deletion or password resets.
  if(path.startsWith('/api/auth/'))return (method==='POST'&&['/api/auth/login','/api/auth/login/2fa','/api/auth/refresh','/api/auth/logout','/api/auth/age-declaration'].includes(path))||(method==='GET'&&['/api/auth/me','/api/auth/check-username','/api/auth/csrf-token'].includes(path));
  return /^\/(?:api\/(?:auth|profiles|live|gifts|notifications|feed|settings|search|upload|media)(?:\/|$)|uploads\/|socket\.io\/)/.test(path)
    && !/(?:withdraw|payment|purchase|checkout|crypto|treasury|oauth|password.reset|forgot.password|email.verif|phone.otp|delete.account)/i.test(path);
}
function parsePath(raw){if(typeof raw!=='string'||!raw.startsWith('/')||raw.startsWith('//')||/[\x00-\x20\\]/.test(raw))return null;const path=raw.split('?')[0];if(/%|\/\.\.?($|\/)|\/\//.test(path))return null;return path}
const hop=new Set(['connection','keep-alive','proxy-authenticate','proxy-authorization','te','trailer','transfer-encoding','upgrade','host','forwarded','x-forwarded-for','x-forwarded-host','x-forwarded-proto','x-real-ip','x-vanta-qa-access']);
function headersFor(req,upstream,upgrade=false){const headers={};for(const [key,value] of Object.entries(req.headers)){if(!hop.has(key)&&!key.startsWith('x-railway-'))headers[key]=value}
  headers.host=upstream.host;headers['x-forwarded-proto']='https';
  if(headers.cookie)headers.cookie=headers.cookie.split(';').map(v=>v.trim()).filter(v=>!v.startsWith(COOKIE+'=')).join('; ');
  if(upgrade){headers.connection='Upgrade';headers.upgrade='websocket'}return headers;
}
function deny(res,status){res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify({error:status===401?'QA access required':'QA request denied'}))}
function rejectSocket(socket,status){socket.end('HTTP/1.1 '+status+' '+(status===401?'Unauthorized':'Forbidden')+'\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')}
export function createGateway({upstream,origin,secret,enabled=false}){
  const target=new URL(upstream);
  if(target.protocol!=='http:'||target.pathname!=='/'||target.username||target.password||target.search||target.hash)throw Error('Invalid fixed upstream');
  if(enabled&&(!/^https:\/\/[a-z0-9-]+-vanta-73db\.vercel\.app$/.test(origin||'')||!(/^[a-f0-9]{64}$/i.test(secret||'')&&new Set(secret).size>=12)))throw Error('Invalid QA access configuration');
  let failures=0,windowStart=Date.now();
  const authorized=req=>enabled&&req.headers.origin===origin&&validSession(secret,cookieValue(req.headers.cookie));
  const cors=(res)=>{res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Access-Control-Allow-Credentials','true');res.setHeader('Vary','Origin');res.setHeader('Cache-Control','no-store')};
  const server=http.createServer((req,res)=>{
    const path=parsePath(req.url);
    if(path==='/gateway_health'&&req.method==='GET'){
      const check=http.get(new URL('/health/ready',target),{timeout:3000},r=>{r.resume();res.writeHead(r.statusCode===200?200:503,{'Cache-Control':'no-store'});res.end(r.statusCode===200?'ready':'not ready')});
      check.on('timeout',()=>check.destroy());check.on('error',()=>{if(!res.headersSent){res.writeHead(503);res.end('not ready')}});return;
    }
    if(!enabled||!path||req.headers.origin!==origin){deny(res,403);return;}
    cors(res);
    if(req.method==='OPTIONS'){
      if(!['/qa/session','/qa/session/status','/qa/session/logout'].includes(path)&&!allowedPath(path,req.headers['access-control-request-method'])){deny(res,403);return;}
      res.setHeader('Access-Control-Allow-Methods','GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers','Authorization, Content-Type, X-VANTA-QA-Access, Range');
      res.writeHead(204);res.end();return;
    }
    if(path==='/qa/session'&&req.method==='POST'){
      if(Date.now()-windowStart>60000){failures=0;windowStart=Date.now()}
      if(failures>=12){deny(res,429);return;}
      if(!equal(req.headers['x-vanta-qa-access'],secret)){failures++;deny(res,401);return;}
      req.resume();
      res.setHeader('Set-Cookie',COOKIE+'='+session(secret)+'; Path=/; Max-Age='+ttl+'; Secure; HttpOnly; SameSite=None; Partitioned');
      res.writeHead(204);res.end();return;
    }
    if(path==='/qa/session/status'&&req.method==='GET'){
      if(!authorized(req)){deny(res,401);return;}
      res.writeHead(204);res.end();return;
    }
    if(path==='/qa/session/logout'&&req.method==='POST'){
      res.setHeader('Set-Cookie',COOKIE+'=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=None; Partitioned');
      res.writeHead(204);res.end();return;
    }
    if(!authorized(req)){deny(res,401);return;}
    if(!allowedPath(path,req.method)||!['GET','HEAD','POST','PUT','PATCH','DELETE'].includes(req.method)){deny(res,403);return;}
    const proxy=http.request({hostname:target.hostname,port:target.port,path:req.url,method:req.method,headers:headersFor(req,target),timeout:30000},up=>{
      // Never forward redirects or allow upstream to replace gateway CORS policy.
      if(up.statusCode>=300&&up.statusCode<400&&up.statusCode!==304){up.resume();deny(res,502);return;}
      for(const [k,v] of Object.entries(up.headers)){if(!hop.has(k)&&!k.startsWith('access-control-')&&k!=='set-cookie'&&k!=='location'&&k!=='cache-control'&&k!=='vary'&&v!==undefined)res.setHeader(k,v)}
      res.statusCode=up.statusCode||502;up.pipe(res);
    });
    proxy.on('timeout',()=>proxy.destroy());proxy.on('error',()=>{if(!res.headersSent)deny(res,502);else res.destroy()});
    res.on('close',()=>proxy.destroy());req.pipe(proxy);
  });
  server.on('upgrade',(req,socket,head)=>{
    const path=parsePath(req.url);
    if(!enabled||req.headers.origin!==origin||path!=='/socket.io/'||req.headers.upgrade?.toLowerCase()!=='websocket'){rejectSocket(socket,403);return;}
    if(!authorized(req)){rejectSocket(socket,401);return;}
    const proxy=http.request({hostname:target.hostname,port:target.port,path:req.url,method:'GET',headers:headersFor(req,target,true),timeout:10000});
    proxy.on('upgrade',(res,remote,remoteHead)=>{
      if(res.statusCode!==101){remote.destroy();rejectSocket(socket,403);return;}
      const lines=['HTTP/1.1 101 Switching Protocols'];
      for(const key of ['upgrade','connection','sec-websocket-accept','sec-websocket-protocol','sec-websocket-extensions'])if(res.headers[key])lines.push(key+': '+res.headers[key]);
      socket.write(lines.join('\r\n')+'\r\n\r\n');if(remoteHead.length)socket.write(remoteHead);if(head.length)remote.write(head);
      socket.on('error',()=>remote.destroy());remote.on('error',()=>socket.destroy());
      socket.on('close',()=>remote.destroy());remote.on('close',()=>socket.destroy());
      // Session expiration bounds active upgrades too.
      const remaining=Math.max(0,Number(cookieValue(req.headers.cookie).split('.')[0])*1000-Date.now());
      const timer=setTimeout(()=>{socket.destroy();remote.destroy()},remaining);timer.unref();
      socket.on('close',()=>clearTimeout(timer));remote.pipe(socket);socket.pipe(remote);
    });
    proxy.on('response',r=>{r.resume();rejectSocket(socket,403)});proxy.on('timeout',()=>proxy.destroy());proxy.on('error',()=>socket.destroy());socket.on('close',()=>proxy.destroy());proxy.end();
  });
  server.requestTimeout=30000;server.headersTimeout=10000;server.maxHeadersCount=80;
  return server;
}
export function fromEnvironment(env){
  if(env.RAILWAY_PROJECT_ID!=='9351616a-94c7-463d-b72c-a37ad3e08204'||env.RAILWAY_ENVIRONMENT_ID!=='bd92d192-403d-48d5-96b9-43756cb8d91a')throw Error('Wrong QA environment');
  if(env.QA_UPSTREAM!=='http://vanta-live-qa-backend.railway.internal:8080')throw Error('Wrong QA upstream');
  const test=env.QA_TEST_LIVEKIT_HOST,prod=env.QA_PRODUCTION_LIVEKIT_HOST;
  if(!/^[a-z0-9-]+\.livekit\.cloud$/.test(test||'')||!/^[a-z0-9-]+\.livekit\.cloud$/.test(prod||'')||test===prod)throw Error('Invalid LiveKit separation');
  const enabled=env.QA_GATEWAY_MODE==='enabled';
  if(!enabled&&env.QA_GATEWAY_MODE!=='locked')throw Error('Unknown gateway mode');
  return {upstream:env.QA_UPSTREAM,origin:env.QA_FRONTEND_ORIGIN,secret:env.QA_ACCESS_SECRET,enabled};
}
