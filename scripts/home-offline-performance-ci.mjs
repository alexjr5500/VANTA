// Reproducible mobile-viewport production-build benchmark using synthetic data.
// No production credentials, user records or third-party network access.
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
const origin = 'http://127.0.0.1:3000';
const user = { id:'offline-qa', username:'offline_qa', email:'offline@example.invalid', status:'ACTIVE', ageEligibility:'adult', role:'USER' };
const token = 'x.' + Buffer.from(JSON.stringify({userId:user.id, sessionId:'synthetic-session',type:'access',exp:Math.floor(Date.now()/1000)+3600})).toString('base64url') + '.x';
const author={id:'fixture-author',username:'offline_author',fullName:'Fixture Author'};
const items=Array.from({length:12},(_,i)=>({id:'fixture-post-'+i,type:'post',content:'Benchmark fixture '+i+' — '.concat('Synthetic text. '.repeat(12)),createdAt:new Date().toISOString(),author,liked:false,saved:false,isReposted:false,likes:0}));
let liked=false, writes=0, attempts=0, bytes=0, compactRequests=0;
const legacyPreviewBytes=Buffer.byteLength(JSON.stringify({offlinePreview:items.map(p=>({id:p.id,kind:'post',authorId:author.id,username:author.username,text:p.content,liked:false,saved:false,reposted:false}))}));
const compactPreviewBytes=Buffer.byteLength(JSON.stringify({offlinePreviewRefs:items.map((_,i)=>[i,0])}));
assert.ok(compactPreviewBytes < legacyPreviewBytes / 10,'offline preview metadata must use less than 10% of legacy fixture payload');
console.log('OFFLINE_PREVIEW_WIRE_BYTES '+JSON.stringify({legacyPreviewBytes,compactPreviewBytes}));
const compareOnly=process.env.VANTA_HOME_COMPARE_ONLY==='true';
const stageBrowser=process.env.VANTA_HOME_STAGE_BROWSER==='true';
const staged=new Map();
let stageInits=0, stageParts=0, stageCompletions=0, stageAborts=0, postSubmissions=0, ordinaryUploads=0;
const fixturePng=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9l8AAAAASUVORK5CYII=','base64');
async function requestBody(req){const chunks=[];for await(const chunk of req)chunks.push(chunk);return Buffer.concat(chunks);}
const api = createServer(async (req,res) => {
  res.setHeader('Access-Control-Allow-Origin',origin);
  res.setHeader('Access-Control-Allow-Methods','GET, PUT, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers',req.headers['access-control-request-headers'] || 'Authorization, Content-Type');
  res.setHeader('Access-Control-Allow-Credentials','true');
  res.setHeader('Timing-Allow-Origin',origin);
  res.setHeader('Content-Type','application/json');
  res.setHeader('Cache-Control','no-store');
  if(req.method==='OPTIONS'){res.writeHead(204);res.end();return;}
  const url = new URL(req.url,'http://127.0.0.1:5000');
  const send=(status,value)=>{const body=JSON.stringify(value);bytes+=Buffer.byteLength(body);res.writeHead(status);res.end(body);};
  if(url.pathname==='/api/auth/me')return send(200,{user});
  if(url.pathname==='/api/feed/home' && url.searchParams.get('offlinePreviewFormat')==='refs-v1')compactRequests++;
  if(url.pathname==='/api/feed/home')return send(200,{items:items.map((p,i)=>({...p,liked:i===0&&liked})),...(url.searchParams.get('offlinePreview')==='1' ? url.searchParams.get('offlinePreviewFormat')==='refs-v1' ? {offlinePreviewRefs:items.map((_,i)=>[i,Number(i===0&&liked)])} : {offlinePreview:items.map((p,i)=>({id:p.id,kind:'post',authorId:author.id,username:author.username,text:p.content,liked:i===0&&liked,saved:false,reposted:false}))} : {})});
  if(req.method==='PUT'&&url.pathname==='/api/feed/fixture-post-0/offline-actions/like'){
    let raw='';for await(const chunk of req)raw+=chunk;
    const body=JSON.parse(raw); attempts++;
    if(body.active!==liked){liked=body.active;writes++;}
    // Simulate lost confirmation after state was applied, then allow retry.
    return attempts===1?send(503,{error:'Synthetic lost confirmation'}):send(200,{liked,likeCount:Number(liked)});
  }
  if(stageBrowser && req.method==='POST' && url.pathname==='/api/upload/chunk/init'){
    const input=JSON.parse((await requestBody(req)).toString());
    if(input.category!=='post-image'||!input.recordId?.startsWith('draft-stage-')||input.fileSize!==fixturePng.length)return send(400,{error:'Invalid synthetic draft'});
    const sessionId='draft-fixture-'+(++stageInits);
    staged.set(sessionId,{status:'ACTIVE',receivedIndexes:[],totalChunks:1,chunkSize:5*1024*1024,expiresAt:new Date(Date.now()+60_000).toISOString()});
    return send(201,{sessionId,chunkSize:5*1024*1024,totalChunks:1});
  }
  if(stageBrowser && req.method==='POST' && url.pathname==='/api/upload/chunk/part'){
    const body=await requestBody(req);
    const id=[...staged.keys()].find(key=>body.includes(Buffer.from(key)));
    const state=staged.get(id);
    if(!state||state.status!=='ACTIVE'||!body.includes(fixturePng))return send(400,{error:'Invalid synthetic chunk'});
    state.receivedIndexes=[0];stageParts++;
    return send(200,{sessionId:id,receivedChunks:1,totalChunks:1,complete:true});
  }
  if(stageBrowser && req.method==='POST' && url.pathname==='/api/upload/chunk/complete'){
    const input=JSON.parse((await requestBody(req)).toString());
    const state=staged.get(input.sessionId);
    if(!state||state.status!=='ACTIVE'||state.receivedIndexes.length!==1)return send(400,{error:'Incomplete synthetic stage'});
    state.status='COMPLETE';stageCompletions++;
    return send(200,{id:'file-'+input.sessionId,url:'/uploads/staging-fixture.png'});
  }
  if(stageBrowser && url.pathname.startsWith('/api/upload/chunk/draft-fixture-')){
    const id=url.pathname.split('/')[4],state=staged.get(id);
    if(!state)return send(404,{error:'Missing stage'});
    if(req.method==='POST'&&url.pathname.endsWith('/abort')){state.status='CANCELLED';stageAborts++;return send(200,{cancelled:true});}
    if(req.method==='GET')return send(200,state);
  }
  if(stageBrowser && req.method==='POST'&&url.pathname==='/api/upload'){ordinaryUploads++;return send(400,{error:'Unexpected normal upload'});}
  if(stageBrowser && req.method==='POST'&&url.pathname==='/api/feed'){
    const body=JSON.parse((await requestBody(req)).toString());
    if(stageCompletions!==1||!body.media?.fileIds?.includes('file-draft-fixture-2')||body.content!=='QA caption')return send(400,{error:'Premature or invalid synthetic post'});
    postSubmissions++;
    return send(200,{id:'published-fixture',type:'post'});
  }
  if(stageBrowser && url.pathname==='/uploads/staging-fixture.png'){
    res.setHeader('Content-Type','image/png');res.writeHead(200);res.end(fixturePng);return;
  }
  if(url.pathname==='/api/settings/celebrations/active')return send(200,{celebrations:[],serverNow:new Date().toISOString()});
  if(url.pathname.includes('unread'))return send(200,{count:0,unreadCount:0});
  if(url.pathname==='/api/settings/privacy')return send(200,{density:'comfortable',language:'en'});
  if(/^\/api\/(feed|profiles|reels|live|communities|stories|notifications)/.test(url.pathname))return send(200,{data:[],count:0});
  return send(404,{error:'Not part of synthetic fixture'});
});
const profile = await mkdtemp(join(tmpdir(), 'vanta-home-performance-'));
let app, browser, ws;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, label, timeout = 45000) {
  const start = Date.now();
  while (Date.now() - start < timeout) { try { const value = await check(); if (value) return value; } catch {} await sleep(compareOnly?50:250); }
  throw new Error('Timed out: ' + label);
}
try {
  await new Promise((resolve, reject) => { api.once('error', reject); api.listen(5000, '127.0.0.1', resolve); });
  app = spawn('npm', ['--prefix', 'frontend', 'run', 'start', '--', '--hostname', '127.0.0.1', '--port', '3000'], { stdio: 'ignore', detached: true });
  await until(async () => (await fetch(origin + '/home')).ok, 'Next.js startup');
  browser = spawn(process.env.CHROME_BIN || 'google-chrome', [
    '--headless=new', '--no-sandbox', '--disable-dev-shm-usage', '--disable-background-networking', '--no-first-run',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1',
    '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank',
  ], { stdio: 'ignore' });
  const port = await until(async () => (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0], 'Chrome debugging');
  const tab = await until(async () => (await (await fetch('http://127.0.0.1:' + port + '/json/list')).json()).find(p => p.type === 'page'), 'Chrome page');
  ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }); });
  let id = 0;
  function cdp(method, params = {}) {
    const requestId = ++id;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { ws.removeEventListener('message', onMessage); reject(new Error('Browser command timed out: ' + method)); }, 30000);
      function onMessage(event) {
        const msg = JSON.parse(event.data);
        if (msg.id !== requestId) return;
        clearTimeout(timer); ws.removeEventListener('message', onMessage);
        if (msg.error) reject(new Error('Browser command failed: ' + method));
        else resolve(msg.result);
      }
      ws.addEventListener('message', onMessage);
      ws.send(JSON.stringify({ id: requestId, method, params }));
    });
  }
  async function evaluate(expression) {
    const value = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (value.exceptionDetails) throw new Error('Browser evaluation failed');
    return value.result.value;
  }


  await cdp('Page.enable');
  await cdp('Network.enable');
  await cdp('Page.addScriptToEvaluateOnNewDocument',{source:'if(location.origin === '+JSON.stringify(origin)+'){localStorage.setItem("vanta_token",'+JSON.stringify(token)+');localStorage.setItem("vanta_user",'+JSON.stringify(JSON.stringify(user))+');}'});
  await cdp('Emulation.setDeviceMetricsOverride',{width:393,height:852,deviceScaleFactor:1,mobile:true});
  const online={offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1};
  async function measure(cold) {
    if (cold) await cdp('Network.clearBrowserCache');
    await cdp('Network.setCacheDisabled',{cacheDisabled:false});
    const priorOrigin=await evaluate('performance.timeOrigin');
    const initialBytes=bytes;const started=Date.now();
    await cdp('Page.navigate',{url:origin+'/home'});
    await until(()=>evaluate('performance.timeOrigin !== '+priorOrigin+' && document.querySelectorAll("[data-vanta-home-feed-card]").length >= 10'),'usable feed cards');
    const usableMs=Date.now()-started;
    const result=await evaluate(`(async()=>{const card=document.querySelector('[data-vanta-home-feed-card]');let root=card.parentElement;while(root&&root.scrollHeight<=root.clientHeight+20)root=root.parentElement;root=root||document.scrollingElement;const gaps=[];await new Promise(resolve=>{let prev=performance.now(),i=0;function frame(t){gaps.push(t-prev);prev=t;root.scrollTop+=50;if(++i<60)requestAnimationFrame(frame);else resolve();}requestAnimationFrame(frame);});const nav=performance.getEntriesByType('navigation')[0];const all=[nav,...performance.getEntriesByType('resource')].filter(Boolean);const sorted=gaps.slice(1).sort((a,b)=>a-b);return {navigationResponseMs:Math.round(nav.responseStart),domInteractiveMs:Math.round(nav.domInteractive),transferBytes:all.reduce((a,b)=>a+b.transferSize,0),resourceRequests:all.length,scrollP95FrameGapMs:Math.round(sorted[Math.floor(sorted.length*.95)]),longFrameCount:sorted.filter(x=>x>50).length,scrollTravelPx:root.scrollTop};})()`);
    return {cold,usableMs,apiResponseBodyBytes:bytes-initialBytes,...result};
  }
  if(compareOnly){
    await cdp('Network.setBypassServiceWorker',{bypass:true});
    const profiles=[
      {name:'wifi',offline:false,latency:30,downloadThroughput:1_250_000,uploadThroughput:625_000},
      {name:'mobile',offline:false,latency:120,downloadThroughput:200_000,uploadThroughput:93_750},
    ];
    const results={};
    for(const {name,...conditions} of profiles){
      await cdp('Network.emulateNetworkConditions',conditions);
      const trials=[];
      for(let i=0;i<5;i++){
        const cold=await measure(true);
        const warm=await measure(false);
        assert.ok(cold.scrollTravelPx>0&&warm.scrollTravelPx>0,'actual scrolling is required for benchmark');
        trials.push({cold,warm});
      }
      results[name]={conditions,trials};
    }
    await cdp('Network.emulateNetworkConditions',online);
    let composer=null;
    if(stageBrowser){
      assert.ok(compactRequests>0,'candidate must negotiate compact preview');
      await evaluate(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.includes('Share something with VANTA'));if(!b)throw Error('composer missing');b.click();return true;})()`);
      await until(()=>evaluate(`Boolean(document.querySelector('[aria-label="Create a post"] input[type=file]:not([capture])'))`),'post composer media input');
      await cdp('DOM.enable');
      async function attach(filename){
        const file=join(profile,filename);
        await writeFile(file,fixturePng);
        const document=await cdp('DOM.getDocument');
        const node=await cdp('DOM.querySelector',{nodeId:document.root.nodeId,selector:'[aria-label="Create a post"] input[type=file]:not([capture])'});
        assert.ok(node.nodeId);
        await cdp('DOM.setFileInputFiles',{nodeId:node.nodeId,files:[file]});
        await until(()=>evaluate('document.body.innerText.includes("Private preparation: 1 ready")'),'private preparation ready');
      }
      await attach('qa-abandon.png');
      assert.equal(stageCompletions,0);assert.equal(postSubmissions,0);
      await evaluate(`(()=>{const b=document.querySelector('[aria-label="Remove qa-abandon.png"]');if(!b)throw Error('remove attachment missing');b.click();return true;})()`);
      await until(()=>stageAborts===1,'removed draft is aborted');
      await attach('qa-publish.png');
      assert.equal(stageCompletions,0);assert.equal(postSubmissions,0);
      await evaluate(`(()=>{const t=document.querySelector('textarea[aria-label="Post content"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(t,'QA caption');t.dispatchEvent(new Event('input',{bubbles:true}));t.dispatchEvent(new Event('change',{bubbles:true}));return true;})()`);
      await sleep(100);
      await evaluate(`(()=>{const b=document.querySelector('[aria-label="Create a post"] button[aria-label="Post"]');if(!b||b.disabled)throw Error('submit unavailable');b.click();return true;})()`);
      await until(()=>postSubmissions===1,'publish after explicit submit');
      assert.equal(stageInits,2);assert.equal(stageParts,2);assert.equal(stageCompletions,1);assert.equal(stageAborts,1);assert.equal(ordinaryUploads,0);
      composer={stageInits,stageParts,stageCompletions,stageAborts,postSubmissions,ordinaryUploads};
    }
    const report={ref:process.env.VANTA_HOME_REF||'unlabelled',profile:'Chromium 393x852 synthetic 12-post text fixture; HTTP cache clear, service worker bypassed',results,composer};
    await mkdir('qa-home-performance',{recursive:true});
    await writeFile('qa-home-performance/comparison.json',JSON.stringify(report,null,2));
    console.log('HOME_COMPARE_QA '+JSON.stringify(report));
  } else {
  const cold=await measure(true);
  await cdp('Network.setCacheDisabled',{cacheDisabled:false});
  const warm=await measure(false);
  assert.ok(compactRequests>0,'candidate must negotiate compact preview');
  await until(()=>evaluate('Boolean(JSON.parse(sessionStorage.getItem("vanta-offline-home-v1")||"null")?.snapshots?.forYou?.rows?.length)'),'eligible preview was saved');
  await cdp('Network.emulateNetworkConditions',{...online,offline:true});
  await until(()=>evaluate(`Boolean(document.querySelector('[aria-label="Offline feed"]'))`),'offline view');
  await evaluate(`(()=>{const card=Array.from(document.querySelectorAll('[aria-label="Offline feed"] article')).find(a=>a.textContent.includes('Benchmark fixture 0'));if(!card)throw Error('missing preview');card.querySelector('button').click();return true;})()`);
  await until(()=>evaluate('document.body.innerText.includes("1 pending actions")'),'queued like');
  await cdp('Network.emulateNetworkConditions',online);
  await until(()=>attempts>=1,'replay attempted');
  await until(()=>evaluate('!JSON.parse(sessionStorage.getItem("vanta-offline-home-v1")||"null")?.intents?.length'),'replay confirmed',60000);
  assert.equal(liked,true);
  assert.equal(writes,1,'repeated desired state must not change the relation twice');
  await mkdir('qa-home-performance',{recursive:true});
  const report={profile:'Chromium headless mobile viewport, local synthetic 12-post feed',cold,warm,offlineReplayAttempts:attempts,fixtureRelationChanges:writes};
  await writeFile('qa-home-performance/benchmark.json',JSON.stringify(report,null,2));
  console.log('HOME_PERFORMANCE_QA '+JSON.stringify(report));
  }
} finally {
  ws?.close();
  if (browser && browser.exitCode === null) browser.kill('SIGTERM');
  if (app && app.exitCode === null) { try { process.kill(-app.pid, 'SIGTERM'); } catch {} }
  api.closeAllConnections?.();
  await new Promise(resolve => api.close(resolve));
  await rm(profile, { recursive: true, force: true }).catch(() => {});
}

