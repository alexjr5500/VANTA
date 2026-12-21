import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import ts from 'typescript';
const profile=await mkdtemp(join(tmpdir(),'vanta-switch-'));
const androidPilot=process.env.VANTA_SWITCH_ANDROID_BRIDGE_CI==='true';
const modules=new Set(['deviceSwitchPilot','deviceAccountApi','sessionSnapshot','nativePushHandoff','pushDeviceState','webPushHandoff','accountSwitchDestination']);
const handoffEvents=[], requestStages=[];
let pushOwner='alice', pushToken='synthetic-android-token-original';
const token=(owner,type)=>'e30.'+Buffer.from(JSON.stringify({userId:owner,sessionId:'session-'+owner,type})).toString('base64url')+'.synthetic';
const user=id=>({id,username:id,status:'ACTIVE',ageEligibility:'adult',role:'USER'});
let active='alice',receipt=null,loseResponse=false,forceMismatch=false,switches=0,recoveries=0;
const api=createServer(async(req,res)=>{
  const path=new URL(req.url,'http://127.0.0.1').pathname;
  const send=(code,value,type='application/json')=>{requestStages.push({method:req.method,path,status:code});res.writeHead(code,{'Content-Type':type,'Cache-Control':'no-store'});res.end(type==='application/json'?JSON.stringify(value):value);};
  if(path==='/'||path==='/reels'||path==='/profile'||path==='/home'||path==='/login'){
    const bridge=androidPilot?`<script>
      window.__VANTA_NATIVE_SETTINGS__={nonce:'synthetic'};
      window.__VANTA_NATIVE_PUSH_STATE__={ownerAwarePush:true,ownerSafeDelivery:true,permission:'granted',token:localStorage.getItem('fixture_fcm')||'synthetic-android-token-original'};
      window.VantaNativeSettings={
        setPushOwnerFence(nonce,owner,id){localStorage.setItem('fixture_owner',owner||'');window.dispatchEvent(new CustomEvent('vanta-native-push-owner-result',{detail:{requestId:id,ok:true}}));},
        rotateFencedPushToken(nonce,id){const token='synthetic-android-token-'+crypto.randomUUID();localStorage.setItem('fixture_fcm',token);window.__VANTA_NATIVE_PUSH_STATE__.token=token;window.dispatchEvent(new CustomEvent('vanta-native-push-rotation-result',{detail:{requestId:id,ok:true}}));}
      };
    </script>`:'';
    return send(200,'<!doctype html><meta charset=utf-8>'+bridge+'<h1>Device switch test</h1>','text/html');
  }
  if(path==='/vanta-sw.js')return send(200,await readFile('frontend/public/vanta-sw.js','utf8'),'text/javascript');
  if(path==='/pushClient')return send(200,'export async function unsubscribeAndUnregister(){return true}','text/javascript');
  if(path==='/authApi')return send(200,'export async function authGetMe(token){const r=await fetch("/me",{headers:{authorization:"Bearer "+token}});if(!r.ok)throw Error("unauthorized");return r.json()}','text/javascript');
  if(path==='/apiClient')return send(200,'export async function apiDelete(path,token,body){const r=await fetch(path,{method:"DELETE",headers:{authorization:"Bearer "+token,"content-type":"application/json"},body:JSON.stringify(body)});if(!r.ok)throw Error("unregister failed");return r.json()}','text/javascript');
  if(path==='/pushApi')return send(200,'export async function registerDevice(token,input,auth){const r=await fetch("/api/push/devices",{method:"POST",headers:{authorization:"Bearer "+auth,"content-type":"application/json"},body:JSON.stringify({token,...input})});if(!r.ok)return null;return r.json()}','text/javascript');
  if(path==='/api/push/devices'){
    if(req.headers.authorization!=='Bearer '+token(active,'access'))return send(403,{});
    let raw='';for await(const chunk of req)raw+=chunk;const body=JSON.parse(raw);
    if(req.method==='DELETE'){
      if(body.token!==pushToken||pushOwner!==active)return send(409,{});
      handoffEvents.push('unregister:'+active);pushOwner=null;return send(200,{success:true,removed:true});
    }
    if(req.method==='POST'&&body.appVersion==='android-owner-v1'&&pushOwner===null&&body.token!==pushToken){
      pushOwner=active;pushToken=body.token;handoffEvents.push('register:'+active);return send(200,{id:'synthetic-device',isActive:true});
    }
    return send(409,{});
  }
  const name=path.slice(1);
  if(modules.has(name)){
    let content=await readFile('frontend/src/lib/'+name+'.ts','utf8');
    content=ts.transpileModule(content,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
    // Browser has no process global; the flags do not control this test's explicitly invoked coordinator.
    content=content.replaceAll('process.env.NEXT_PUBLIC_DEVICE_ACCOUNT_PREVIEW','"true"').replaceAll('process.env.NEXT_PUBLIC_DEVICE_ACCOUNT_SWITCH_ENABLED','"true"').replaceAll('process.env.NEXT_PUBLIC_DEVICE_ACCOUNT_ANDROID_ENABLED',JSON.stringify(androidPilot?'true':'false'));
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
  await cdp('Page.enable');
  if(androidPilot) await cdp('Emulation.setUserAgentOverride',{userAgent:'Mozilla/5.0 VANTAAndroid'});
  await cdp('Page.navigate',{url:origin+'/profile'});
  await until(()=>evaluate('location.origin==='+JSON.stringify(origin)+'&&document.readyState==="complete"'),'load');
  await evaluate('localStorage.setItem("vanta_token",'+JSON.stringify(token('alice','access'))+');localStorage.setItem("vanta_refresh_token",'+JSON.stringify(token('alice','refresh'))+');localStorage.setItem("vanta_user",'+JSON.stringify(JSON.stringify(user('alice')))+');true');
  const owner=()=>evaluate('JSON.parse(localStorage.getItem("vanta_user")||"null")?.id||null');
  async function checkPlatform(){
    const ready=await evaluate('import("/deviceSwitchPilot").then(async m=>({ready:await m.pilotPlatformReady(),android:/\\bVANTAAndroid\\b/.test(navigator.userAgent),lock:!!navigator.locks,bridge:!!window.VantaNativeSettings,secure:isSecureContext}))');
    console.log('DEVICE_SWITCH_PLATFORM '+JSON.stringify(ready));
    assert.equal(ready.android,androidPilot);
    assert.equal(ready.ready,true,'pilot platform must be ready before starting');
  }
  await checkPlatform();
  const trigger=async(source,target)=>{
    await until(()=>evaluate('document.readyState==="complete"'),'document ready before switch');
    await checkPlatform();
    // Start asynchronously; the expected navigation may destroy the original
    // execution context. Capture a sanitized result instead of swallowing errors.
    await evaluate('void import("/deviceSwitchPilot").then(m=>m.beginPilotSwitch('+JSON.stringify(source)+','+JSON.stringify(target)+',()=>{document.body.dataset.fenced="true"})).catch(e=>{document.body.dataset.switchRejected=e?.name||"Error"});true');
  };
  async function awaitOwner(expected,label){
    try{await until(async()=>await owner()===expected&&await evaluate('!localStorage.getItem("vanta_device_switch_pending")&&document.readyState==="complete"'),label);}
    catch(error){
      let state=null;try{state=await evaluate('({owner:JSON.parse(localStorage.getItem("vanta_user")||"null")?.id||null,pending:!!localStorage.getItem("vanta_device_switch_pending"),nativePending:localStorage.getItem("vanta_native_push_handoff_pending")?.split(":")[0]||null,fence:localStorage.getItem("fixture_owner"),rejected:document.body.dataset.switchRejected||null,bridge:!!window.VantaNativeSettings})');}catch{}
      console.error('DEVICE_SWITCH_FAILURE '+JSON.stringify({label,state,active,switches,recoveries,pushOwner,handoffEvents,requestStages:requestStages.slice(-40)}));
      throw error;
    }
  }
  await trigger('alice','bob');
  await awaitOwner('bob','Bob active');
  await until(()=>evaluate('location.pathname==="/profile"&&document.readyState==="complete"&&!document.body.dataset.fenced'),'profile tab retained');
  assert.equal(switches,1);
  if(!androidPilot){
    assert.equal(await evaluate('localStorage.getItem("vanta_web_push_owner")'),'bob');
    assert.equal(await evaluate('caches.open("vanta-notification-owner-v1").then(c=>c.match(location.origin+"/__vanta_notification_owner")).then(r=>r.json()).then(r=>r.owner)'),'bob');
  }
  if(androidPilot){
    assert.equal(pushOwner,'bob');
    assert.equal(await evaluate('localStorage.getItem("fixture_owner")'),'bob');
    assert.deepEqual(handoffEvents,['unregister:alice','register:bob']);
  }
  loseResponse=true;
  await trigger('bob','alice');
  await awaitOwner('alice','Alice recovered');
  await until(()=>evaluate('location.pathname==="/profile"&&document.readyState==="complete"&&!document.body.dataset.fenced'),'profile tab retained after recovery');
  assert.equal(recoveries,1);
  if(!androidPilot){
    assert.equal(await evaluate('localStorage.getItem("vanta_web_push_owner")'),'alice');
    assert.equal(await evaluate('caches.open("vanta-notification-owner-v1").then(c=>c.match(location.origin+"/__vanta_notification_owner")).then(r=>r.json()).then(r=>r.owner)'),'alice');
  }
  if(androidPilot){
    assert.equal(pushOwner,'alice');
    assert.equal(await evaluate('localStorage.getItem("fixture_owner")'),'alice');
    assert.deepEqual(handoffEvents,['unregister:alice','register:bob','unregister:bob','register:alice']);
  }
  forceMismatch=true;
  await trigger('alice','bob');
  await awaitOwner(null,'mismatch cleared');
  assert.equal(switches,3);
  if(!androidPilot) assert.equal(await evaluate('caches.open("vanta-notification-owner-v1").then(c=>c.match(location.origin+"/__vanta_notification_owner")).then(r=>r.json()).then(r=>r.owner)'),null);
  if(androidPilot){
    assert.equal(pushOwner,null);
    assert.equal(await evaluate('localStorage.getItem("fixture_owner")'),'');
    assert.deepEqual(handoffEvents,['unregister:alice','register:bob','unregister:bob','register:alice','unregister:alice','register:bob','unregister:bob']);
  }
  console.log((androidPilot?'DEVICE_SWITCH_ANDROID_BRIDGE_SIMULATION':'DEVICE_SWITCH_CHROMIUM_QA')+': two-account round trip, lost response recovery, mismatched profile fails closed');
}finally{
  ws?.close();if(browser&&browser.exitCode===null)browser.kill('SIGTERM');
  api.closeAllConnections();await new Promise(r=>api.close(r));
  await rm(profile,{recursive:true,force:true,maxRetries:3,retryDelay:200}).catch(()=>{});
}
