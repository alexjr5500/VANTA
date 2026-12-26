// Runs the actual VANTA frontend and Android WebView against a loopback-only
// synthetic API. No real user account, production token, or push provider.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {execFileSync, spawn} from 'node:child_process';
import {mkdir, writeFile, mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const pkg='com.vanta.app.ageqa', activity=pkg+'/com.vanta.app.MainActivity';
const origin='http://127.0.0.1:3000', out='qa-notification-evidence';
const user={id:'notification-qa',username:'notification_qa',fullName:'Notification QA',email:'notification@example.invalid',status:'ACTIVE',ageEligibility:'adult',role:'USER'};
const claims={userId:user.id,sessionId:'synthetic-notification-session',type:'access',exp:Math.floor(Date.now()/1000)+3600};
const token='e30.'+Buffer.from(JSON.stringify(claims)).toString('base64url')+'.synthetic';
const fcm='synthetic-notification-qa-fcm-token';
const defaults={pushAlerts:true,chatAlerts:true,chatRequestAlerts:true,mentionsAlerts:true,likesAlerts:true,commentsAlerts:true,followersAlerts:true,groupAlerts:true,channelAlerts:true,liveAlerts:true,liveInteractionsAlerts:true,birthdayAlerts:true,anniversaryAlerts:true,emailAlerts:true,muteSocialAlerts:false,followingOnlySocialAlerts:false};
const author={id:'fixture-author',username:'fixture_author',fullName:'Fixture Author'};
const posts=[{id:'fixture-post-1',type:'post',content:'Synthetic notification QA feed',createdAt:new Date().toISOString(),author,liked:false,saved:false,isReposted:false,likes:0}];
let prefs={...defaults}, writes=[], registrations=[], unregisters=0;
const trace=[];
let app,ws,cdpId=0,browser,browserProfile;
const previewOnly=process.env.VANTA_NOTIFICATION_BROWSER_PREVIEW==='true';
const onlyFlow=process.env.VANTA_NOTIFICATION_FLOW||null;
assert(!onlyFlow||['allow','deny','skip','links'].includes(onlyFlow),'Unknown flow');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const adb=(...args)=>execFileSync('adb',args,{encoding:'utf8',timeout:30000,maxBuffer:8*1024*1024}).trim();
const readBody=async req=>{let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>64000)throw Error('Oversized fixture request');}return JSON.parse(raw||'{}');};
const api=createServer(async(req,res)=>{
  res.setHeader('Access-Control-Allow-Origin',origin);
  res.setHeader('Access-Control-Allow-Methods','GET, PUT, POST, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers',req.headers['access-control-request-headers']||'Authorization, Content-Type');
  res.setHeader('Access-Control-Allow-Credentials','true');
  res.setHeader('Content-Type','application/json');
  res.setHeader('Cache-Control','no-store');
  const path=new URL(req.url,'http://127.0.0.1:5000').pathname;
  const send=(status,body)=>{res.writeHead(status);res.end(JSON.stringify(body));};
  if(req.method==='OPTIONS'){res.writeHead(204);res.end();return;}
  try{
    const auth=req.headers.authorization==='Bearer '+token;
    if(path==='/api/auth/me')return auth?send(200,{user}):send(401,{error:'No synthetic session'});
    if(path==='/api/settings/notifications'){
      if(!auth)return send(401,{error:'No synthetic session'});
      if(req.method==='GET')return send(200,prefs);
      if(req.method==='PUT'){
        const body=await readBody(req);
        if(!Object.entries(body).every(([k,v])=>k in defaults&&typeof v==='boolean'))return send(400,{error:'Unexpected preference'});
        prefs={...prefs,...body};writes.push(body);return send(200,{preferences:prefs});
      }
    }
    if(path==='/api/push/config')return send(200,{success:true,config:{providers:{fcm:true,webpush:false}}});
    if(path==='/api/push/devices'){
      if(!auth)return send(401,{error:'No synthetic session'});
      if(req.method==='POST'){
        const body=await readBody(req);
        if(body.token!==fcm||body.provider!=='fcm'||body.platform!=='android')return send(400,{error:'Not a synthetic Android registration'});
        registrations.push({...body,important:!prefs.likesAlerts});return send(200,{device:{id:'synthetic-android-device',isActive:true,platform:'android',provider:'fcm'}});
      }
      if(req.method==='DELETE'){unregisters++;return send(200,{success:true,removed:true});}
      if(req.method==='GET')return send(200,{devices:registrations.length?[{id:'synthetic-android-device',isActive:true}]:[]});
    }
    if(path==='/api/feed/home')return send(200,{items:posts});
    if(path==='/api/feed/fixture-post-1'&&req.method==='GET')return send(200,posts[0]);
    if(path==='/api/settings/celebrations/active')return send(200,{celebrations:[],serverNow:new Date().toISOString()});
    if(path.includes('unread'))return send(200,{count:0,unreadCount:0});
    if(path==='/api/settings/privacy')return send(200,{density:'comfortable',language:'en'});
    if(/^\/api\/(feed|profiles|reels|live|communities|stories|notifications|chat)/.test(path))return send(200,{data:[],count:0});
    return send(404,{error:'Not part of synthetic fixture'});
  }catch{if(!res.headersSent)return send(400,{error:'Invalid fixture input'});res.end();}
});

async function until(check,label,timeout=60000){
  const start=Date.now();let last;
  while(Date.now()-start<timeout){try{const value=await check();if(value)return value;}catch(e){last=e;}await sleep(300);}
  throw Error('Timed out: '+label+(last?' ('+last.message+')':''));
}
function cdp(method,params={}){
  const id=++cdpId,socket=ws;
  return new Promise((resolve,reject)=>{
    if(!socket||socket.readyState!==WebSocket.OPEN)return reject(Error('CDP socket is not open'));
    const timer=setTimeout(()=>finish(Error('CDP '+method)),8000);
    function finish(error,result){clearTimeout(timer);socket.removeEventListener('message',receive);socket.removeEventListener('close',closed);socket.removeEventListener('error',closed);error?reject(error):resolve(result);}
    function receive(event){const message=JSON.parse(event.data);if(message.id!==id)return;finish(message.error?Error(method+': '+message.error.message):null,message.result);}
    function closed(){finish(Error('CDP socket closed: '+method));}
    socket.addEventListener('message',receive);socket.addEventListener('close',closed);socket.addEventListener('error',closed);
    socket.send(JSON.stringify({id,method,params}));
  });
}
async function evaluate(expression){
  const value=await cdp('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
  if(value.exceptionDetails)throw Error('WebView evaluation: '+JSON.stringify(value.exceptionDetails.exception?.description));
  return value.result.value;
}
function appPid(){try{return adb('shell','pidof',pkg).split(/\s+/)[0]||null;}catch{return null;}}
async function stopApp(){
  ws?.close();ws=null;
  try{adb('forward','--remove','tcp:9222');}catch{}
  adb('shell','am','force-stop',pkg);
  await until(()=>!appPid(),'previous Android process stopped',15000);
  await sleep(1000);
}
async function launch(){
  const launchResult=adb('shell','am','start','-W','-n',activity);
  console.log('QA activity launch: '+launchResult.replace(/\n/g,' | '));
  assert(!/Error:|Exception/.test(launchResult),'Android activity launch failed');
}
async function attach(){
  ws?.close();ws=null;
  const pid=await until(appPid,'activity PID',15000);
  try{adb('forward','--remove','tcp:9222');}catch{}
  adb('forward','tcp:9222','localabstract:webview_devtools_remote_'+pid);
  const tab=await until(async()=>{const list=await(await fetch('http://127.0.0.1:9222/json/list',{signal:AbortSignal.timeout(3000)})).json();return list.find(t=>t.type==='page'&&t.url?.startsWith(origin));},'actual WebView CDP',25000);
  ws=new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('CDP connection timed out')),5000);ws.addEventListener('open',()=>{clearTimeout(timer);resolve();},{once:true});ws.addEventListener('error',()=>{clearTimeout(timer);reject(Error('CDP connection error'));},{once:true});});
  await cdp('Page.enable');await evaluate('document.readyState');
  console.log('QA WebView attached, Android PID '+pid);
}
async function diagnostics(label){
  console.error('QA diagnostics for '+label+'; process present='+Boolean(appPid()));
  for(const [name,args] of [['activity',['shell','dumpsys','activity','activities']],['crash',['logcat','-b','crash','-d','-t','200']],['exit-info',['shell','dumpsys','activity','exit-info',pkg]],['recent',['logcat','-d','-b','main','-b','system','-t','5000','ActivityTaskManager:I','ActivityManager:I','AndroidRuntime:E','chromium:E','lmkd:I','*:S']]]){
    try{await writeFile(out+'/'+label+'-'+name+'.txt',adb(...args));}catch{}
  }
  await screenshot(label+'-failure').catch(()=>{});
}
function screenXml(){
  adb('shell','rm','-f','/sdcard/vanta-notification-qa.xml');
  adb('shell','uiautomator','dump','/sdcard/vanta-notification-qa.xml');
  const xml=adb('shell','cat','/sdcard/vanta-notification-qa.xml');
  assert(xml.includes('<hierarchy'),'Empty Android UI hierarchy');
  return xml;
}
function focusedWindow(){
  const activities=adb('shell','dumpsys','activity','activities');
  return activities.split('\n').find(line=>line.includes('topResumedActivity='))||activities.split('\n').find(line=>line.includes('mResumedActivity:'))||'';
}
const grantWindow=(focus)=>/permissioncontroller.*GrantPermissionsActivity/i.test(focus);
async function assertNoSystemPrompt(label){
  // Read the real focused window without attaching the flaky UiAutomation
  // accessibility service to the app WebView. Require foreground app.
  const focus=await until(()=>{const f=focusedWindow();return grantWindow(f)||f.includes(activity)?f:null;},label+' foreground Android activity',30000);
  assert(!grantWindow(focus)&&focus.includes(activity),label+': '+focus);
}
async function screenshot(label){
  if(previewOnly){const result=await cdp('Page.captureScreenshot',{format:'png'});await writeFile(out+'/'+label+'.png',Buffer.from(result.data,'base64'));return;}
  const png=execFileSync('adb',['exec-out','screencap','-p'],{timeout:30000,maxBuffer:16*1024*1024});
  assert(png.length>1000,'Screenshot is empty');
  await writeFile(out+'/'+label+'.png',png);
}
async function systemChoice(kind){
  const id='permission_'+kind+'_button';
  const focus=await until(()=>{const f=focusedWindow();return grantWindow(f)?f:null;},'Android PermissionController foreground activity');
  console.log('Real Android permission window focused: '+focus.trim());
  assert(await dialogOpen(),'VANTA onboarding disappeared before Android permission choice');
  assert.equal(await choice(),null,'Onboarding marked complete before OS decision');
  assert.notEqual(await nativeState(),'denied','Native state published denial while permission dialog was open');
  const xml=await until(()=>{const value=screenXml();return value.includes(id)?value:null;},'Android system '+kind+' button',15000);
  const node=xml.match(new RegExp('<node[^>]*resource-id="[^"]*'+id+'"[^>]*>'))?.[0];
  const bounds=node?.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
  assert(bounds,'Actual Android permission button bounds absent');
  await screenshot('system-'+kind);
  adb('shell','input','tap',String(Math.round((+bounds[1]+ +bounds[3])/2)),String(Math.round((+bounds[2]+ +bounds[4])/2)));
}
async function tap(selector){
  const rect=await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)return null;e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
  assert(rect,'Missing tappable element: '+selector);
  await cdp('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[rect]});
  await cdp('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
}
const dialogOpen=()=>evaluate('!!document.querySelector("dialog.vanta-notification-onboarding[open]")');
const nativeState=()=>evaluate('window.__VANTA_NATIVE_PUSH_STATE__?.permission||null');
const choice=()=>evaluate('localStorage.getItem("vanta_notification_onboarding_v1:notification-qa")');
const actualGrant=()=>/android\.permission\.POST_NOTIFICATIONS: granted=true/.test(adb('shell','dumpsys','package',pkg));
async function fresh(label){
  await stopApp();adb('shell','pm','clear',pkg);
  prefs={...defaults};writes=[];registrations=[];unregisters=0;
  await launch();await attach();
  await until(()=>evaluate('location.pathname==="/login"&&document.readyState==="complete"'),'unauthenticated login');
  await until(async()=>await nativeState()==='default','fresh Android permission state');
  assert(!await dialogOpen(),'Onboarding appeared on login');
  await assertNoSystemPrompt('OS permission prompt appeared before sign-in');
  assert(!actualGrant(),'Permission already granted after fresh install');
  if(label==='allow')await screenshot('01-login-no-prompt');
  await evaluate('localStorage.setItem("vanta_token",'+JSON.stringify(token)+');localStorage.setItem("vanta_user",'+JSON.stringify(JSON.stringify(user))+');true');
  await cdp('Page.navigate',{url:origin+'/home'});
  await until(dialogOpen,'VANTA onboarding after authentication');
  await until(()=>evaluate('!document.querySelector(".vanta-notification-onboarding-next")?.disabled'),'Next enabled');
  await assertNoSystemPrompt('OS prompt appeared before deliberate opt-in');
  assert.equal(writes.length,0,'Preferences changed without choice');
  assert.equal(registrations.length,0,'Device registered before permission');
  await sleep(500);
  await screenshot('02-'+label+'-onboarding');
}
async function restartAndCheck(expected,label){
  // Let OS permission result handling and durable storage settle first.
  await sleep(1500);
  await stopApp();await launch();
  await until(async()=>{
    if(!appPid())throw Error('Android activity process exited after restart');
    try{
      if(!ws||ws.readyState!==WebSocket.OPEN)await attach();
      return await evaluate('["/home","/reels"].includes(location.pathname)&&document.readyState==="complete"');
    }catch(error){ws?.close();ws=null;throw error;}
  },'reopened authenticated feed',90000);
  await until(async()=>await nativeState()===expected,'reopened OS permission state');
  await sleep(2000);
  assert(!await dialogOpen(),'Onboarding repeated after '+label);
  await assertNoSystemPrompt('OS prompt repeated after '+label);
}
async function browserPreview(){
  browserProfile=await mkdtemp(join(tmpdir(),'vanta-notification-visual-'));
  browser=spawn(process.env.CHROME_BIN||'google-chrome',['--headless=new','--no-sandbox','--disable-dev-shm-usage','--disable-background-networking','--no-first-run','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1','--remote-debugging-port=0','--user-data-dir='+browserProfile,'about:blank'],{stdio:'ignore'});
  const port=await until(async()=>(await readFile(join(browserProfile,'DevToolsActivePort'),'utf8')).split('\n')[0],'Chrome debugging');
  const tab=await until(async()=>(await(await fetch('http://127.0.0.1:'+port+'/json/list')).json()).find(p=>p.type==='page'),'Chrome tab');
  ws=new WebSocket(tab.webSocketDebuggerUrl);await new Promise((resolve,reject)=>{ws.addEventListener('open',resolve,{once:true});ws.addEventListener('error',reject,{once:true});});
  await cdp('Page.enable');
  await cdp('Emulation.setDeviceMetricsOverride',{width:393,height:852,deviceScaleFactor:2,mobile:true});
  await cdp('Emulation.setUserAgentOverride',{userAgent:'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/130.0.0.0 Mobile Safari/537.36 VANTAAndroid'});
  await cdp('Page.addScriptToEvaluateOnNewDocument',{source:'if(location.origin==='+JSON.stringify(origin)+'){window.__VANTA_NATIVE_SETTINGS__={nonce:"synthetic-browser-preview"};window.__VANTA_NATIVE_PUSH_STATE__={permission:"default",permissionPrompt:true,token:'+JSON.stringify(fcm)+',ownerAwarePush:true,ownerSafeDelivery:true};window.VantaNativeSettings={requestNotificationPermission(){throw Error("Native permission is not testable in browser preview");}};}'});
  await cdp('Page.navigate',{url:origin+'/login'});
  await until(()=>evaluate('location.pathname==="/login"&&document.readyState==="complete"'),'browser login');
  assert(!await dialogOpen());
  await evaluate('localStorage.setItem("vanta_token",'+JSON.stringify(token)+');localStorage.setItem("vanta_user",'+JSON.stringify(JSON.stringify(user))+');true');
  await cdp('Page.navigate',{url:origin+'/home'});
  await until(dialogOpen,'actual candidate dialog in mobile Chromium');
  await until(()=>evaluate('!document.querySelector(".vanta-notification-onboarding-next")?.disabled'),'Next enabled');
  await sleep(750);await screenshot('browser-preview-all');
  await evaluate('document.querySelector(\'input[value="important"]\').click()');
  assert(await evaluate('document.querySelector(\'input[value="important"]\').checked'));
  await screenshot('browser-preview-important');
  await evaluate('document.querySelector(".vanta-notification-onboarding-skip").click()');
  await until(async()=>!await dialogOpen(),'browser preview skip');
  assert.equal(await choice(),'skipped');assert.equal(writes.length,0);assert.equal(registrations.length,0);
  console.log('VANTA_NOTIFICATION_BROWSER_VISUAL_PASSED: real frontend, mock native bridge, skip only; no OS permission claim');
}
try{
  await mkdir(out,{recursive:true});
  await new Promise((resolve,reject)=>{api.once('error',reject);api.listen(5000,'127.0.0.1',resolve);});
  app=spawn('npm',['--prefix','frontend','run','start','--','--hostname','127.0.0.1','--port','3000'],{stdio:'inherit',detached:true});
  await until(async()=>(await fetch(origin+'/login')).ok,'Next production build startup',90000);
  if(previewOnly){await browserPreview();}
  else {
  const failures=[];
  async function runFlow(label,fn){
    if(onlyFlow&&onlyFlow!==label)return;
    try{await fn();console.log('QA flow passed: '+label);}
    catch(error){failures.push({label,error:error.message});console.error('QA flow failed: '+label+': '+error.message);await diagnostics(label);}
  }
  await runFlow('allow',async()=>{
  await fresh('allow');
  await tap('input[value="important"]');
  assert(await evaluate('document.querySelector(\'input[value="important"]\').checked'));
  await screenshot('03-important-selected');
  await tap('.vanta-notification-onboarding-next');
  await systemChoice('allow');
  await until(async()=>await nativeState()==='granted'&&actualGrant(),'real OS grant');
  await until(()=>registrations.length>0,'server-confirmed synthetic device registration');
  assert.equal(writes.length,1);assert.equal(writes[0].likesAlerts,false);assert.equal(writes[0].chatAlerts,true);assert.equal(registrations[0].important,true);
  await until(async()=>!await dialogOpen()&&await choice()==='important','Onboarding closes only after successful OS grant');
  const result={flow:'allow important',realOsGrant:true,accountPresetConfirmed:true,syntheticDeviceRegistered:true,noRepeat:null};
  trace.push(result);
  await restartAndCheck('granted','allow');
  result.noRepeat=true;
  });
  await runFlow('deny',async()=>{
  await fresh('deny');
  await tap('.vanta-notification-onboarding-next');
  await systemChoice('deny');
  await until(async()=>await nativeState()==='denied','real OS denial');
  assert(!actualGrant());assert.equal(writes.length,1);assert.equal(writes[0].likesAlerts,true);assert.equal(registrations.length,0);
  await until(async()=>!await dialogOpen()&&await choice()==='all','Onboarding closes only after OS denial');
  const result={flow:'deny all',realOsGrant:false,accountPresetConfirmed:true,syntheticDeviceRegistered:false,noRepeat:null};
  trace.push(result);
  await restartAndCheck('denied','deny');
  assert.equal(registrations.length,0);
  result.noRepeat=true;
  });
  await runFlow('skip',async()=>{
  await fresh('skip');
  await tap('.vanta-notification-onboarding-skip');
  await until(async()=>!await dialogOpen(),'Not now dismissal');
  assert.equal(await choice(),'skipped');assert.equal(await nativeState(),'default');assert(!actualGrant());assert.equal(writes.length,0);assert.equal(registrations.length,0);await assertNoSystemPrompt('OS prompt appeared after skip');
  const result={flow:'skip',realOsGrant:false,accountPresetConfirmed:false,syntheticDeviceRegistered:false,noRepeat:null};
  trace.push(result);
  await restartAndCheck('default','skip');
  assert.equal(writes.length,0);assert.equal(registrations.length,0);
  await screenshot('04-feed-after-skip-restart');
  result.noRepeat=true;
  });
  await runFlow('links',async()=>{
    const hosts=['vanta-nu.vercel.app','vanta-frontend-production-26cc360d.up.railway.app'];
    const route='/post/fixture-post-1';
    await stopApp();adb('shell','pm','clear',pkg);
    // QA-only signing key cannot verify production assetlinks. Manually approve
    // the two hosts on this disposable emulator, then exercise the real implicit
    // Android resolver. Never execute this command on a user's device.
    adb('shell','pm','set-app-links','--package',pkg,'2','all');
    // The fixture is signed with a disposable key. Explicitly enable Open
    // supported links for the test user, rather than assuming default settings.
    adb('shell','pm','set-app-links-allowed','--user','0','--package',pkg,'true');
    adb('shell','pm','set-app-links-user-selection','--user','0','--package',pkg,'true','all');
    const linkState=adb('shell','pm','get-app-links','--user','0',pkg);
    console.log('QA-only Android link association: '+linkState.replace(/\n/g,' | '));
    for(const host of hosts)assert(linkState.includes(host+': approved')||linkState.includes(host+': verified'),linkState);
    await writeFile(out+'/qa-manual-domain-association.txt',linkState);
    function candidates(url){
      // MATCH_DEFAULT_ONLY mirrors implicit Activity resolution; query lists
      // candidates and does not try to predict the preferred resolver.
      return adb('shell','cmd','package','query-activities','--brief','--query-flags','65536','--user','0','-a','android.intent.action.VIEW','-c','android.intent.category.BROWSABLE','-d',"'"+url+"'");
    }
    async function launchLink(url){
      const matches=candidates(url);
      assert(matches.includes(pkg),url+' not registered in Android manifest: '+matches);
      const started=adb('shell','am','start','-W','--user','0','-a','android.intent.action.VIEW','-c','android.intent.category.BROWSABLE','-d',"'"+url+"'");
      console.log('Implicit link '+url+' => '+started.replace(/\n/g,' | '));
      assert(!/Error:|Exception/.test(started),started);
      await until(()=>focusedWindow().includes(activity),'implicit App Link chose VANTA without chooser: '+url,15000);
    }
    await launchLink('https://'+hosts[0]+route);
    await attach();
    await until(()=>evaluate('location.pathname==="/login" && new URLSearchParams(location.search).get("next")==='+JSON.stringify(route)),'signed-out app link retains exact destination at login');
    assert(!await dialogOpen());
    await screenshot('links-signed-out-next');
    // Seed only the synthetic fixture session, then reload the same login URL.
    // This exercises the authenticated-entry redirect, not password/OAuth login.
    await evaluate('localStorage.setItem("vanta_token",'+JSON.stringify(token)+');localStorage.setItem("vanta_user",'+JSON.stringify(JSON.stringify(user))+');true');
    await cdp('Page.reload');
    await until(()=>evaluate('location.origin==='+JSON.stringify(origin)+'&&location.pathname==='+JSON.stringify(route)),'sign-in resumes shared post');
    await until(()=>evaluate('document.body.innerText.includes("Synthetic notification QA feed")'),'exact fixture post rendered');
    await assertNoSystemPrompt('No automatic permission dialog from post link');
    await screenshot('links-post-after-auth');
    const warmPaths=['/profile/fixture_author','/post/fixture-post-1','/reels/fixture-reel','/homes/fixture-home','/live/fixture-stream','/stories/fixture-author?start=fixture-story','/communities/fixture-community','/intent/follow?username=fixture_author'];
    const routed=[];
    for(const host of hosts){
      for(const path of warmPaths){
        let expected=origin+path, navigated=false;
        const listener=event=>{const m=JSON.parse(event.data);if(m.method==='Page.frameNavigated'&&m.params?.frame?.url===expected)navigated=true;};
        ws.addEventListener('message',listener);
        try{
          await launchLink('https://'+host+path);
          await until(async()=>navigated||await evaluate('location.href==='+JSON.stringify(expected)),'warm app link '+host+path,30000);
          await assertNoSystemPrompt('Foreground VANTA for '+path);
          routed.push(host+path);
        }finally{ws.removeEventListener('message',listener);}
      }
    }
    await stopApp();
    await launchLink('https://'+hosts[1]+route);
    await attach();
    await until(()=>evaluate('location.href==='+JSON.stringify(origin+route)),'cold authenticated Railway share maps to QA frontend');
    await until(()=>evaluate('document.body.innerText.includes("Synthetic notification QA feed")'),'cold share renders exact post');
    await screenshot('links-cold-railway-post');
    for(const path of ['/download','/login','/admin','/checkout']){
      for(const host of hosts)assert(!candidates('https://'+host+path).includes(pkg),'Web-only path resolved to app: '+path);
    }
    await stopApp();adb('uninstall',pkg);
    assert(!candidates('https://'+hosts[0]+route).includes(pkg),'Uninstalled app still selected');
    trace.push({flow:'links',manualAssociationOnly:true,implicitWarmRoutes:routed,coldLinks:2,signedOutDestinationPreserved:true,exactPostRendered:true,webOnlyPathsExcluded:true,uninstalledAppNotSelected:true});
  });
  if(failures.length)throw Error(JSON.stringify(failures));
  console.log('VANTA_ANDROID_NOTIFICATION_QA_PASSED '+JSON.stringify(trace));
  }
} catch(error){
  console.error(previewOnly?'VANTA_NOTIFICATION_BROWSER_VISUAL_FAILED':'VANTA_ANDROID_NOTIFICATION_QA_FAILED',error.message);
  await screenshot(previewOnly?'browser-preview-failure':'failure').catch(()=>{});
  throw error;
} finally {
  if(!previewOnly)await writeFile(out+'/results.json',JSON.stringify({candidate:'606ff2ce5c12a7523dfcfbdd18a323b4670d7dbd',synthetic:true,onlyFlow,flows:trace},null,2));
  ws?.close();
  if(browser?.pid&&browser.exitCode===null)browser.kill('SIGTERM');
  if(browserProfile)await rm(browserProfile,{recursive:true,force:true,maxRetries:3,retryDelay:200}).catch(()=>{});
  if(app?.pid)try{process.kill(-app.pid,'SIGTERM');}catch{}
  api.closeAllConnections();
  await new Promise(r=>api.close(r));
}
