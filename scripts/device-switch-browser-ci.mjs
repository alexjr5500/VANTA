import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import ts from 'typescript';
const profile=await mkdtemp(join(tmpdir(),'vanta-switch-'));
const modules=new Set(['deviceSwitchPilot','deviceAccountApi','sessionSnapshot']);
const token=(owner,type)=>'e30.'+Buffer.from(JSON.stringify({userId:owner,sessionId:'session-'+owner,type})).toString('base64url')+'.synthetic';
const user=id=>({id,username:id,status:'ACTIVE',ageEligibility:'adult',role:'USER'});
let active='alice',receipt=null,loseResponse=false,forceMismatch=false,switches=0,recoveries=0;
const api=createServer(async(req,res)=>{
  const path=new URL(req.url,'http://127.0.0.1').pathname;
  const send=(code,value,type='application/json')=>{res.writeHead(code,{'Content-Type':type,'Cache-Control':'no-store'});res.end(type==='application/json'?JSON.stringify(value):value);};
  if(path==='/'||path==='/reels')return send(200,'<!doctype html><meta charset=utf-8><h1>Device switch test</h1>','text/html');
  if(path==='/authApi')return send(200,'export async function authGetMe(token){const r=await fetch("/me",{headers:{authorization:"Bearer "+token}});if(!r.ok)throw Error("unauthorized");return r.json()}','text/javascript');
  const name=path.slice(1);
  if(modules.has(name)){
    let content=await readFile('frontend/src/lib/'+name+'.ts','utf8');
    content=ts.transpileModule(content,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
    // Browser has no process global; the flags do not control this test's explicitly invoked coordinator.
    content=content.replaceAll('process.env.NEXT_PUBLIC_DEVICE_ACCOUNT_PREVIEW','"true"').replaceAll('process.env.NEXT_PUBLIC_DEVICE_ACCOUNT_SWITCH_PILOT','"true"').replaceAll('process.env.NEXT_PUBLIC_DEVICE_ACCOUNT_ANDROID_PILOT','"false"');
    return send(200,content,'text/javascript');
  }
  if(path==='/me'){
    if(req.headers.authorization!=='Bearer '+token(active,'access'))return send(401,{});
    return send(200,{user:user(forceMismatch?'unrelated':active)});
  }
  if(path==='/api/device-accounts/switch'||path==='/api/device-accounts/recover'){
    let raw='';for await(const chunk of req)raw+=chunk;const body=JSON.parse(raw);
    if(path.endsWith('/switch')){
      if(req.headers.authorization!=='Bearer '+token(active,'access')||body.userId===active||!['alice','bob'].includes(body.userId))return send(403,{});
      receipt={source:active,target:body.userId,nonce:body.nonce};active=body.userId;switches++;
      if(loseResponse){loseResponse=false;return send(503,{});}
    }else{
      if(!receipt||req.headers.authorization!=='Bearer '+token(receipt.source,'access')||body.userId!==receipt.target||body.nonce!==receipt.nonce)return send(403,{});
      receipt=null;recoveries++;
    }
    return send(200,{userId:active,token:token(active,'access'),refreshToken:token(active,'refresh'),expiresIn:900});
  }
  return send(404,{});
});
let browser,ws;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function until(check,label){for(let i=0;i<150;i++){try{const v=await check();if(v)return v;}catch{}await sleep(200);}throw Error('Timeout '+label);}
try{
  await new Promise(r=>api.listen(0,'127.0.0.1',r));
  const origin='http://127.0.0.1:'+api.address().port;
  browser=spawn(process.env.CHROME_BIN||'google-chrome',['--headless=new','--no-sandbox','--disable-dev-shm-usage','--disable-background-networking','--no-first-run','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'],{stdio:'ignore'});
  const port=await until(async()=>(await readFile(join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0],'Chrome port');
  const tab=await until(async()=>(await(await fetch('http://127.0.0.1:'+port+'/json/list')).json()).find(p=>p.type==='page'),'Chrome tab');
  ws=new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((r,j)=>{ws.addEventListener('open',r,{once:true});ws.addEventListener('error',j,{once:true});});
  let id=0;
  function cdp(method,params={}){const n=++id;return new Promise((r,j)=>{const timer=setTimeout(()=>{ws.removeEventListener('message',receive);j(Error('CDP '+method));},20000);function receive(e){const m=JSON.parse(e.data);if(m.id!==n)return;clearTimeout(timer);ws.removeEventListener('message',receive);m.error?j(Error(method)):r(m.result);}ws.addEventListener('message',receive);ws.send(JSON.stringify({id:n,method,params}));});}
  async function evaluate(expression){const v=await cdp('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(v.exceptionDetails)throw Error('Browser evaluation: '+JSON.stringify(v.exceptionDetails.exception?.description));return v.result.value;}
  await cdp('Page.navigate',{url:origin});
  await until(()=>evaluate('location.origin==='+JSON.stringify(origin)+'&&document.readyState==="complete"'),'load');
  await evaluate('localStorage.setItem("vanta_token",'+JSON.stringify(token('alice','access'))+');localStorage.setItem("vanta_refresh_token",'+JSON.stringify(token('alice','refresh'))+');localStorage.setItem("vanta_user",'+JSON.stringify(JSON.stringify(user('alice')))+');true');
  const owner=()=>evaluate('JSON.parse(localStorage.getItem("vanta_user")||"null")?.id||null');
  const trigger=async(source,target)=>{try{await evaluate('import("/deviceSwitchPilot").then(m=>m.beginPilotSwitch('+JSON.stringify(source)+','+JSON.stringify(target)+',()=>{document.body.dataset.fenced="true"}))');}catch{/* navigation can destroy evaluation context */}};
  await trigger('alice','bob');
  await until(async()=>await owner()==='bob'&&await evaluate('!localStorage.getItem("vanta_device_switch_pending")'),'Bob active');
  assert.equal(switches,1);
  loseResponse=true;
  await trigger('bob','alice');
  await until(async()=>await owner()==='alice'&&await evaluate('!localStorage.getItem("vanta_device_switch_pending")'),'Alice recovered');
  assert.equal(recoveries,1);
  forceMismatch=true;
  await trigger('alice','bob');
  await until(async()=>await owner()===null&&await evaluate('!localStorage.getItem("vanta_device_switch_pending")'),'mismatch cleared');
  assert.equal(switches,3);
  console.log('DEVICE_SWITCH_CHROMIUM_QA: two-account round trip, lost response recovery, mismatched profile fails closed');
}finally{
  ws?.close();if(browser&&browser.exitCode===null)browser.kill('SIGTERM');
  api.closeAllConnections();await new Promise(r=>api.close(r));
  await rm(profile,{recursive:true,force:true,maxRetries:3,retryDelay:200}).catch(()=>{});
}
