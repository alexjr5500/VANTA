// Isolated actual SDK bridge smoke; opt-in provider traffic only in protected CI.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const http=require('node:http');
const {randomUUID}=require('node:crypto');
const {performance}=require('node:perf_hooks');
const {createTestIssuer}=require('./agora-test-issuer.cjs');
assert.equal(process.env.GITHUB_ACTIONS,'true');
const mode=process.env.VANTA_AGORA_TEST_MODE;
assert.ok(['offline','cloud'].includes(mode));
assert.equal(process.env.DATABASE_URL,undefined);
const root=path.join(process.env.RUNNER_TEMP,'vanta-agora-tools');
const {chromium}=require(path.join(root,'node_modules/playwright'));
const esbuild=require(path.join(root,'node_modules/esbuild'));
const {RtcTokenBuilder,RtcRole}=require(path.join(root,'node_modules/agora-token'));
assert.equal(typeof RtcTokenBuilder.buildTokenWithUid,'function');
assert.ok(Number.isInteger(RtcRole.PUBLISHER)&&Number.isInteger(RtcRole.SUBSCRIBER));
const channel='vanta-ci-'+randomUUID().replace(/-/g,'');
const fixtureApp='a'.repeat(32),fixtureCertificate='b'.repeat(32);
let appId=fixtureApp,certificate=fixtureCertificate;
if(mode==='cloud'){
  assert.equal(process.env.VANTA_AGORA_COHOST_AUTH_CONFIRMED,'yes','Enable co-host token authentication first');
  assert.equal(process.env.VANTA_AGORA_DEDICATED_TEST_PROJECT,'yes','Dedicated nonproduction project required');
  appId=process.env.VANTA_TEST_AGORA_APP_ID;certificate=process.env.VANTA_TEST_AGORA_APP_CERTIFICATE;
  assert.notEqual(appId,fixtureApp);assert.notEqual(certificate,fixtureCertificate);
  assert.notEqual(appId,process.env.VANTA_PRODUCTION_AGORA_APP_ID||'');
}
const issue=createTestIssuer({appId,certificate,buildToken:RtcTokenBuilder.buildTokenWithUid.bind(RtcTokenBuilder),publisher:RtcRole.PUBLISHER,subscriber:RtcRole.SUBSCRIBER});
const credentials={host:issue(channel,'host'),viewer:issue(channel,'viewer'),guest:issue(channel,'guest'),control:issue(channel,'control')};
for(const value of Object.values(credentials)) assert.ok(value.token.startsWith('007'));
const entry=path.join(root,'entry.ts');
const adapter=path.resolve(__dirname,'../../frontend/src/lib/agoraPrototype.ts');
fs.writeFileSync(entry,`
import AgoraRTC from 'agora-rtc-sdk-ng';
import {createAgoraPrototype} from ${JSON.stringify(adapter)};
AgoraRTC.setLogLevel(4);
AgoraRTC.disableLogUpload();
(window as any).makeAgora=()=>{
  const client=AgoraRTC.createClient({mode:'live',codec:'vp8'});
  const adapter=createAgoraPrototype({
    setClientRole: role=>client.setClientRole(role),
    join:(app,channel,token,uid)=>client.join(app,channel,token,uid),
    leave:()=>client.leave(),
    publish:tracks=>client.publish(tracks as any),
    unpublish:tracks=>client.unpublish(tracks as any),
    get remoteUsers(){return client.remoteUsers;},
    subscribe:(uid,kind)=>client.subscribe(uid,kind)
  });
  return {client,adapter,sdk:AgoraRTC};
};
`);
const bundle=path.join(root,'bundle.js');
const server=http.createServer((req,res)=>{
 if(req.url==='/bundle.js'){res.writeHead(200,{'Content-Type':'application/javascript','Cache-Control':'no-store'});fs.createReadStream(bundle).pipe(res);return;}
 if(req.url!=='/'){res.writeHead(404).end();return;}
 res.writeHead(200,{'Content-Type':'text/html','Cache-Control':'no-store'});
 res.end('<!doctype html><html><body><div id="video" style="width:1280px;height:720px"></div><script src="/bundle.js"></script></body></html>');
});
async function open(browser,origin,credential){
 const context=await browser.newContext({permissions:['camera','microphone'],viewport:{width:1440,height:900}});
 const page=await context.newPage();
 if(mode==='offline'){
   await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
 }
 try{
   await page.goto(origin);await page.waitForFunction(()=>typeof window.makeAgora==='function');
   await page.evaluate(()=>{window.session=window.makeAgora();window.localTracks=[];window.remote={};});
   if(credential) await page.evaluate(c=>window.session.adapter.join(c),credential);
   return {context,page};
 }catch(error){await context.close();throw error;}
}
async function publish(c,role){
 return c.page.evaluate(async role=>{
   const {sdk,adapter}=window.session;
   const [audio,video]=await Promise.all([sdk.createMicrophoneAudioTrack(),sdk.createCameraVideoTrack({encoderConfig:{width:1280,height:720,frameRate:30,bitrateMin:600,bitrateMax:1800}})]);
   window.localTracks.push(audio,video);
   const start=performance.now();
   await adapter.publish([{source:'microphone',track:audio},{source:'camera',track:video}]);
   return {publishMs:performance.now()-start,role};
 },role);
}
async function receive(c,uid,render=true){
 await c.page.waitForFunction(uid=>{const u=window.session.client.remoteUsers.find(u=>u.uid===uid);return u?.hasAudio&&u?.hasVideo;},uid,{timeout:30000});
 await c.page.evaluate(async({uid,render})=>{
   const {adapter}=window.session;
   const video=await adapter.subscribe(uid,'video');
   const audio=await adapter.subscribe(uid,'audio');
   window.remote[uid]={video,audio};
   audio.play();
   if(render)video.play('video');
 },{uid,render});
 if(render){
   await c.page.waitForFunction(()=>{const v=document.querySelector('#video video');return v&&v.videoWidth>0&&v.readyState>=2;},undefined,{timeout:30000});
   await c.page.evaluate(()=>new Promise((resolve,reject)=>{const v=document.querySelector('#video video');const timer=setTimeout(()=>reject(Error('frame timeout')),10000);v.requestVideoFrameCallback(()=>{clearTimeout(timer);resolve();});}));
 }
 await c.page.waitForFunction(uid=>{const s=window.remote[uid]?.audio?.getStats();return s&&s.receiveBitrate>0;},uid,{timeout:20000});
}
async function close(c){
 if(!c)return;
 try{await c.page.evaluate(async()=>{try{await window.session.adapter.leave();}finally{for(const t of window.localTracks||[]){try{t.stop();t.close();}catch{}}}});}
 finally{await c.context.close();}
}
async function main(){
 await esbuild.build({entryPoints:[entry],bundle:true,platform:'browser',format:'iife',outfile:bundle,logLevel:'error'});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const origin='http://127.0.0.1:'+server.address().port;
 let browser,host,viewer,guest,control;
 try{
   browser=await chromium.launch({headless:true,args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--autoplay-policy=no-user-gesture-required']});
   if(mode==='offline'){
     const c=await open(browser,origin);
     try{
       const result=await c.page.evaluate(async()=>{
         const {adapter,sdk,client}=window.session;
         const track=await sdk.createCameraVideoTrack({encoderConfig:'720p_1'});
         window.localTracks.push(track);
         const live=track.getMediaStreamTrack().readyState==='live';
         let denied=false;try{await adapter.publish([{source:'camera',track}]);}catch{denied=true;}
         return {live,denied,disconnected:client.connectionState==='DISCONNECTED'};
       });
       assert.deepEqual(result,{live:true,denied:true,disconnected:true});
       console.log('PASS actual Agora SDK loaded, camera acquired, unjoined publication denied, AccessToken2 generated locally');
     }finally{await close(c);}
     return;
   }
   const start=performance.now();
   host=await open(browser,origin,credentials.host);
   const pub=await publish(host,'host');
   const hostReadyMs=performance.now()-start;
   const joinedAt=performance.now();
   viewer=await open(browser,origin,credentials.viewer);
   await receive(viewer,101);
   const firstFrameAndAudioMs=performance.now()-joinedAt;
   await viewer.page.waitForFunction(()=>{const v=document.querySelector('#video video');return v&&Math.min(v.videoWidth,v.videoHeight)>=720;},undefined,{timeout:30000});
   const hdReadyMs=performance.now()-joinedAt;
   console.log('AGORA_MEDIA '+JSON.stringify({hostReadyMs,hostPublishMs:pub.publishMs,firstFrameAndAudioMs,hdReadyMs}));
   guest=await open(browser,origin,credentials.guest);
   await publish(guest,'guest');
   await receive(viewer,103,false);
   console.log('PASS real host and guest tracks received by viewer');
   // Deliberately bypass our own client-side role check, using the subscriber
   // token. This must not permit publishing at the provider.
   const escalation=await viewer.page.evaluate(async()=>{
     const {sdk,client}=window.session;
     const track=await sdk.createCameraVideoTrack({encoderConfig:'720p_1'});
     window.localTracks.push(track);
     try{await client.setClientRole('host');await client.publish([track]);return true;}catch{return false;}
   });
   assert.equal(escalation,false,'Provider accepted subscriber-token publication');
   control=await open(browser,origin,credentials.control);
   await receive(control,101);
   console.log('PASS subscriber-token escalation denied and independent control media received');
 }finally{
   const results=await Promise.allSettled([control,guest,viewer,host].map(close));
   if(browser)await browser.close();
   await new Promise(r=>server.close(r));
   assert.ok(results.every(r=>r.status==='fulfilled'),'One or more Agora session cleanup operations failed');
 }
}
main().catch(error=>{console.error('Agora acceptance failed; sanitized class:',error?.name==='TimeoutError'?'timeout':'assertion-or-sdk');process.exitCode=1;});
