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
const sessionModule=path.resolve(__dirname,'../../frontend/src/lib/mediaSession.ts');
fs.writeFileSync(entry,`
import AgoraRTC from 'agora-rtc-sdk-ng';
import {createAgoraPrototype} from ${JSON.stringify(adapter)};
import {createMediaSession} from ${JSON.stringify(sessionModule)};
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
  const lifecycle=createMediaSession({agora:()=>adapter});
  return {client,adapter,lifecycle,sdk:AgoraRTC};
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
   if(credential) await page.evaluate(c=>window.session.lifecycle.join(c),credential);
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
async function receive(c,uid,render=true,startedAt=performance.now()){
 await c.page.waitForFunction(uid=>{const u=window.session.client.remoteUsers.find(u=>u.uid===uid);return u?.hasAudio&&u?.hasVideo;},uid,{timeout:30000});
 await c.page.evaluate(async({uid,render})=>{
   const {adapter}=window.session;
   const video=await adapter.subscribe(uid,'video');
   const audio=await adapter.subscribe(uid,'audio');
   window.remote[uid]={video,audio};
   audio.play();
   if(render)video.play('video');
 },{uid,render});
 // Start independent observations together, not audio after video.
 const audioReady=c.page.waitForFunction(uid=>{const s=window.remote[uid]?.audio?.getStats();return s&&s.receiveBitrate>0;},uid,{timeout:20000}).then(()=>performance.now()-startedAt);
 const videoReady=render?(async()=>{
   await c.page.waitForFunction(()=>{const v=document.querySelector('#video video');return v&&v.videoWidth>0&&v.readyState>=2;},undefined,{timeout:30000});
   await c.page.evaluate(()=>new Promise((resolve,reject)=>{const v=document.querySelector('#video video');const timer=setTimeout(()=>reject(Error('frame timeout')),10000);v.requestVideoFrameCallback(()=>{clearTimeout(timer);resolve();});}));
   return performance.now()-startedAt;
 })():Promise.resolve(null);
 const hdReady=render?c.page.waitForFunction(()=>{const v=document.querySelector('#video video');return v&&Math.min(v.videoWidth,v.videoHeight)>=720&&v.readyState>=2;},undefined,{timeout:30000}).then(()=>performance.now()-startedAt):Promise.resolve(null);
 const [audioReadyMs,firstFrameMs,hdReadyMs]=await Promise.all([audioReady,videoReady,hdReady]);
 return {audioReadyMs,firstFrameMs,hdReadyMs};
}
async function playbackSnapshot(c,uid){
 return c.page.evaluate(uid=>{
   const video=document.querySelector('#video video');
   if(!video)throw Error('Missing viewer video');
   const q=video.getVideoPlaybackQuality();
   const stats=window.remote[uid]?.video?.getStats();
   const bitrate=stats?.receiveBitrate;
   return {clock:performance.now(),width:video.videoWidth,height:video.videoHeight,total:q.totalVideoFrames,dropped:q.droppedVideoFrames,inboundKbps:Number.isFinite(bitrate)?bitrate/1000:null};
 },uid);
}
async function close(c){
 if(!c)return;
 try{await c.page.evaluate(async()=>{try{await window.session.lifecycle.leave();}finally{for(const t of window.localTracks||[]){try{t.stop();t.close();}catch{}}}});}
 finally{await c.context.close();}
}
async function main(){
 await esbuild.build({entryPoints:[entry],bundle:true,platform:'browser',format:'iife',outfile:bundle,logLevel:'error'});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const origin='http://127.0.0.1:'+server.address().port;
 let browser,host,viewer,guest,control;
 let stage='browser-start', primaryFailure=false;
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
   stage='host-join';
   const start=performance.now();
   host=await open(browser,origin,credentials.host);
   stage='host-publish';
   const pub=await publish(host,'host');
   const hostReadyMs=performance.now()-start;
   const joinedAt=performance.now();
   stage='viewer-join';
   viewer=await open(browser,origin,credentials.viewer);
   stage='viewer-receive';
   const readiness=await receive(viewer,101,true,joinedAt);
   const firstFrameAndAudioMs=Math.max(readiness.firstFrameMs,readiness.audioReadyMs);
   stage='viewer-playback-sample';
   const before=await playbackSnapshot(viewer,101);
   await new Promise(r=>setTimeout(r,5000));
   const after=await playbackSnapshot(viewer,101);
   const elapsed=(after.clock-before.clock)/1000;
   const total=after.total-before.total,dropped=after.dropped-before.dropped;
   assert.ok(elapsed>0&&total>dropped&&dropped>=0,'No presented frames in playback sample');
   assert.ok(Math.min(after.width,after.height)>=720,'HD layer did not persist');
   console.log('AGORA_MEDIA '+JSON.stringify({hostReadyMs,hostPublishMs:pub.publishMs,...readiness,firstFrameAndAudioMs,decodedWidth:after.width,decodedHeight:after.height,renderedFps:(total-dropped)/elapsed,droppedFrames:dropped,inboundKbps:after.inboundKbps,bitrateMethod:'sdk-point-sample'}));
   stage='guest-join';
   guest=await open(browser,origin,credentials.guest);
   stage='guest-publish';
   await publish(guest,'guest');
   stage='guest-receive';
   await receive(viewer,103,false);
   // Video must actually be received, not merely listed as a publication.
   await viewer.page.waitForFunction(()=>{
     const stats=window.remote[103]?.video?.getStats();
     return stats&&stats.receiveBitrate>0;
   },undefined,{timeout:20000});
   console.log('PASS real host and guest tracks received by viewer');
   // Establish independent positive control BEFORE the negative test so an
   // assertion failure cannot hide whether normal media still works.
   stage='control-join';
   control=await open(browser,origin,credentials.control);
   stage='control-receive';
   await receive(control,101);
   console.log('PASS independent authorized control received host media');
   stage='subscriber-probe';
   assert.ok(Date.now()+30000<credentials.viewer.expiresAt,'Subscriber credential must be unexpired throughout probe');
   await control.page.evaluate(()=>{
     const {client}=window.session;
     window.unauthorizedEvents=[];
     client.on('user-published',(user,kind)=>{
       if(user.uid===102&&(kind==='audio'||kind==='video'))window.unauthorizedEvents.push(kind);
     });
   });
   // Bypass adapter intentionally in the isolated synthetic channel. Do not
   // treat an arbitrary SDK failure (e.g. capture or network failure) as proof.
   const escalation=await viewer.page.evaluate(async()=>{
     const {sdk,client}=window.session;
     const [audio,video]=await Promise.all([sdk.createMicrophoneAudioTrack(),sdk.createCameraVideoTrack({encoderConfig:'720p_1'})]);
     window.localTracks.push(audio,video);
     if([audio,video].some(t=>t.getMediaStreamTrack().readyState!=='live'))throw Error('capture-not-live');
     const safeCode=e=>typeof e?.code==='string'&&/^[A-Z][A-Z0-9_]{0,63}$/.test(e.code)?e.code:'UNCLASSIFIED';
     let role='resolved',roleError=null,publish='not-attempted',publishError=null;
     try{await client.setClientRole('host');}catch(e){role='rejected';roleError=safeCode(e);}
     if(role==='resolved'){
       try{await client.publish([audio,video]);publish='resolved';}catch(e){publish='rejected';publishError=safeCode(e);}
     }
     return {role,roleError,publish,publishError,connectionState:client.connectionState};
   });
   // Give remote publication events time to propagate even when the local
   // promise rejects. Report only booleans, media kinds and bounded codes.
   await new Promise(r=>setTimeout(r,5000));
   const observation=await control.page.evaluate(()=>{
     const u=window.session.client.remoteUsers.find(u=>u.uid===102);
     return {audio:!!u?.hasAudio,video:!!u?.hasVideo,events:[...new Set(window.unauthorizedEvents)].sort()};
   });
   console.log('AGORA_SUBSCRIBER_PROBE '+JSON.stringify({role:escalation.role,roleError:escalation.roleError,publish:escalation.publish,publishError:escalation.publishError,connected:escalation.connectionState==='CONNECTED',observation}));
   stage='control-recheck';
   const healthy=await control.page.evaluate(()=>window.session.client.connectionState==='CONNECTED');
   assert.ok(healthy,'Independent control lost connection');
   await control.page.waitForFunction(()=>{
     const host=window.remote[101];return host?.audio?.getStats()?.receiveBitrate>0&&host?.video?.getStats()?.receiveBitrate>0;
   },undefined,{timeout:15000});
   console.log('PASS control host media remained healthy during authorization probe');
   stage='subscriber-verdict';
   assert.ok(!observation.audio&&!observation.video&&!observation.events.length,'Unauthorized subscriber media advertised to control');
   assert.notEqual(escalation.publish,'resolved','Subscriber SDK publish resolved; provider denial not established');
   assert.equal(escalation.connectionState,'CONNECTED','Subscriber disconnected; authorization denial inconclusive');
   // Keep ambiguous failures closed rather than claiming that all SDK errors
   // establish token enforcement. Codes outside this conservative list are
   // reported above for manual classification against provider documentation.
   const code=escalation.roleError||escalation.publishError;
   assert.ok(['NOT_AUTHORIZED','NO_AUTHORIZED','PERMISSION_DENIED','INVALID_PRIVILEGE','TOKEN_PRIVILEGE_NOT_ENOUGH','ERR_NO_AUTHORIZED','LIVE_STREAMING_PUBLISH_STREAM_NOT_AUTHORIZED'].includes(code),'Provider authorization denial not established');
   console.log('PASS explicit subscriber authorization denial and independent control playback');
 }catch(error){
   primaryFailure=true;
   console.error('AGORA_FAILURE_STAGE '+JSON.stringify({stage,errorClass:error?.name==='TimeoutError'?'timeout':'assertion-or-sdk'}));
   throw error;
 }finally{
   const results=await Promise.allSettled([control,guest,viewer,host].map(close));
   console.log('AGORA_CLEANUP '+JSON.stringify({attempted:[control,guest,viewer,host].filter(Boolean).length,failures:results.filter(r=>r.status==='rejected').length}));
   if(browser)await browser.close();
   await new Promise(r=>server.close(r));
   if(!primaryFailure)assert.ok(results.every(r=>r.status==='fulfilled'),'One or more Agora session cleanup operations failed');
 }
}
main().catch(error=>{console.error('Agora acceptance failed; sanitized class:',error?.name==='TimeoutError'?'timeout':'assertion-or-sdk');process.exitCode=1;});
