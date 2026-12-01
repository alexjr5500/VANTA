// Local real media A/B or explicitly authorized dedicated Cloud 720p benchmark. No VANTA accounts or production data.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { randomUUID } = require('node:crypto');
const { performance } = require('node:perf_hooks');
assert.equal(process.env.GITHUB_ACTIONS,'true');
assert.equal(process.env.VANTA_LIVE_PERFORMANCE_CI,'1');
assert.equal(process.env.DATABASE_URL,undefined);
const cloud=process.env.VANTA_LIVEKIT_CLOUD_PERFORMANCE==='yes';
const reuseAcceptance=process.env.VANTA_LIVE_CAPTURE_REUSE_ACCEPTANCE==='yes';
assert.ok(!(cloud&&reuseAcceptance),'Capture reuse acceptance is loopback only');
function directCloud(value){
  const u=new URL(value);
  assert.ok(['https:','wss:'].includes(u.protocol)&&/^[a-z0-9-]+\.livekit\.cloud$/i.test(u.hostname)&&!u.username&&!u.password&&!u.port&&u.pathname==='/'&&!u.search&&!u.hash,'Direct LiveKit Cloud project endpoint required');
  return u.hostname.toLowerCase();
}
let signalEndpoint='ws://127.0.0.1:7880';
if(cloud){
  const host=directCloud(process.env.LIVEKIT_HOST);
  assert.notEqual(host,directCloud(process.env.VANTA_LIVEKIT_PRODUCTION_HOST),'Dedicated nonproduction project required');
  assert.ok(process.env.LIVEKIT_API_KEY&&process.env.LIVEKIT_API_SECRET,'Dedicated test keys required');
  signalEndpoint='wss://'+host;
}else{
  assert.equal(process.env.LIVEKIT_HOST,'http://127.0.0.1:7880');
  assert.match(process.env.LIVEKIT_API_KEY || '',/^ci_[a-f0-9]{24}$/);
  assert.match(process.env.LIVEKIT_API_SECRET || '',/^[a-f0-9]{64}$/);
}
const toolPath=path.join(process.env.RUNNER_TEMP,'vanta-live-browser/node_modules/playwright');
const { chromium }=require(toolPath);
require('ts-node/register/transpile-only');
const { LiveKitService }=require('../src/services/livekit.service.ts');
const { RoomServiceClient }=require('livekit-server-sdk');
const { liveCaptureQuality, liveEncodingTier }=require('../../frontend/src/lib/livePerformance.ts');
const service=new LiveKitService();
const admin=new RoomServiceClient(process.env.LIVEKIT_HOST,process.env.LIVEKIT_API_KEY,process.env.LIVEKIT_API_SECRET);
const bundle=require.resolve('livekit-client',{paths:[path.resolve(__dirname,'../../frontend')]});
assert.match(path.basename(bundle),/^livekit-client\.umd(?:\.min)?\.js$/);
// Compile the actual shared frontend helper, not a duplicated test implementation.
const reuseSource=reuseAcceptance?require('typescript').transpileModule(
  fs.readFileSync(path.resolve(__dirname,'../../frontend/src/lib/previewCaptureReuse.ts'),'utf8'),
  {compilerOptions:{module:require('typescript').ModuleKind.CommonJS,target:require('typescript').ScriptTarget.ES2020}}
).outputText:null;
const server=http.createServer((req,res)=>{
  if(req.url==='/reuse.js'&&reuseSource){
    res.writeHead(200,{'Content-Type':'application/javascript'});
    res.end('(function(){const exports={};'+reuseSource+';window.previewReuse=exports;})();');return;
  }
  if(req.url==='/sdk.js'){res.writeHead(200,{'Content-Type':'application/javascript'});fs.createReadStream(bundle).pipe(res);return;}
  if(req.url!=='/'){res.writeHead(404).end();return;}
  res.writeHead(200,{'Content-Type':'text/html','Content-Security-Policy':cloud?"default-src 'self'; connect-src 'self' https://*.livekit.cloud wss://*.livekit.cloud; media-src 'self' blob:; script-src 'self'":"default-src 'self'; connect-src 'self' ws://127.0.0.1:7880 http://127.0.0.1:7880; media-src 'self' blob:; script-src 'self'"});
  res.end('<!doctype html><html><body><script src="/sdk.js"></script>'+(reuseAcceptance?'<script src="/reuse.js"></script>':'')+'</body></html>');
});
const ms=n=>Math.round(n*10)/10;
const sleep=n=>new Promise(r=>setTimeout(r,n));
const profiles={
  ...(cloud?{}:{legacy:{tier:'1080p',degradation:'maintain-resolution'}}),
  balanced:{tier:liveCaptureQuality('auto'),degradation:'balanced'}
};
async function client(browser,origin,token,profile) {
  const context=await browser.newContext({permissions:['camera','microphone'],viewport:{width:1440,height:900}});
  const page=await context.newPage();
  try {
    await page.goto(origin);
    await page.evaluate(async ({token,profile,signalEndpoint,cloud})=>{
      const lk=window.LivekitClient;
      const preset=profile.tier==='1080p'?lk.VideoPresets.h1080:lk.VideoPresets.h720;
      const room=new lk.Room({adaptiveStream:false,dynacast:true,videoCaptureDefaults:{resolution:preset.resolution},
        publishDefaults:{videoEncoding:preset.encoding,degradationPreference:profile.degradation,simulcast:true}});
      window.room=room;window.tracks={};window.reconnects=0;
      room.on(lk.RoomEvent.Reconnected,()=>window.reconnects++);
      room.on(lk.RoomEvent.TrackSubscribed,(track,pub,p)=>{
        const key=p.identity+':'+track.kind;
        const el=track.attach();el.muted=true;el.autoplay=true;el.playsInline=true;
        if(track.kind==='video'){el.width=1280;el.height=720;pub.setVideoQuality(lk.VideoQuality.HIGH);}
        document.body.appendChild(el);window.tracks[key]={track,el};
        void el.play().catch(()=>{});
      });
      room.on(lk.RoomEvent.TrackUnsubscribed,(track,pub,p)=>{
        for(const el of track.detach())el.remove();
        delete window.tracks[p.identity+':'+track.kind];
      });
      const start=performance.now();
      await room.connect(signalEndpoint,token,{autoSubscribe:true,...(cloud?{}:{rtcConfig:{iceServers:[]}})});
      window.signalMs=performance.now()-start;
    },{token,profile,signalEndpoint,cloud});
    return {context,page};
  } catch(err){await context.close();throw err;}
}
async function frame(c){
  await c.page.waitForFunction(()=>{const e=window.tracks['host:video']?.el;return e&&e.videoWidth>0&&e.readyState>=2;},undefined,{timeout:25000});
  await c.page.evaluate(()=>new Promise((resolve,reject)=>{
    const e=window.tracks['host:video'].el;
    const timer=setTimeout(()=>reject(Error('No presented video frame')),10000);
    e.requestVideoFrameCallback(()=>{clearTimeout(timer);resolve();});
  }));
}
async function audio(c){
  await c.page.waitForFunction(async()=>{
    const track=window.tracks['host:audio']?.track;
    if(!track||typeof track.getRTCStatsReport!=='function')return false;
    const s=await track.getRTCStatsReport();
    return !!s&&Array.from(s.values()).some(x=>x.type==='inbound-rtp'&&x.bytesReceived>0);
  },undefined,{timeout:20000});
}
async function snapshot(c){
  return c.page.evaluate(async()=>{
    const entry=window.tracks['host:video'];
    const e=entry?.el;
    if(!e)throw Error('Missing viewer video');
    const q=e.getVideoPlaybackQuality();
    const report=await entry.track.getRTCStatsReport();
    const stats=Array.from(report?.values()||[]).find(x=>x.type==='inbound-rtp'&&(x.kind==='video'||x.mediaType==='video'));
    return {clock:performance.now(),total:q.totalVideoFrames,dropped:q.droppedVideoFrames,width:e.videoWidth,height:e.videoHeight,
      bytes:stats?.bytesReceived??null,packets:stats?.packetsReceived??null,lost:stats?.packetsLost??null,
      jitter:stats?.jitter??null,freeze:stats?.totalFreezesDuration??null};
  });
}
const delta=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&b>=a?b-a:null;
async function trial(browser,origin,profileName,index){
  const profile=profiles[profileName],room='ci-benchmark-'+randomUUID();
  let host,viewer,created=false,stage='create-room';
  try{
    await service.createRoom(room);created=true;
    stage='host-join';
    const start=performance.now();
    host=await client(browser,origin,await service.generateHostToken(room,'host','host'),profile);
    stage='host-publish';
    const published=await host.page.evaluate(async()=>{
      const before=performance.now();
      await Promise.all([window.room.localParticipant.setCameraEnabled(true),window.room.localParticipant.setMicrophoneEnabled(true)]);
      const track=window.room.localParticipant.getTrackPublication(window.LivekitClient.Track.Source.Camera)?.track?.mediaStreamTrack;
      if(!track||track.readyState!=='live')throw Error('Host camera not live');
      const settings=track.getSettings();
      return {publishMs:performance.now()-before,width:settings.width??null,height:settings.height??null};
    });
    const hostReadyMs=performance.now()-start;
    const viewerStart=performance.now();
    stage='viewer-join';
    viewer=await client(browser,origin,await service.generateViewerToken(room,'viewer','viewer'),profile);
    stage='viewer-readiness';
    const [firstFrameMs,audioReadyMs,hdReadyMs]=await Promise.all([
      frame(viewer).then(()=>performance.now()-viewerStart),
      audio(viewer).then(()=>performance.now()-viewerStart),
      viewer.page.waitForFunction(()=>{const e=window.tracks['host:video']?.el;return e&&Math.min(e.videoWidth,e.videoHeight)>=720&&e.readyState>=2;},undefined,{timeout:25000}).then(()=>performance.now()-viewerStart)
    ]);
    stage='viewer-playback-sample';
    const before=await snapshot(viewer);
    await sleep(5000);
    const after=await snapshot(viewer);
    assert.ok(Math.min(after.width,after.height)>=720,'HD layer did not persist');
    const elapsed=(after.clock-before.clock)/1000;
    const total=delta(before.total,after.total),dropped=delta(before.dropped,after.dropped),bytes=delta(before.bytes,after.bytes);
    assert.ok(total!==null&&dropped!==null&&total>dropped&&elapsed>0,'No presented frames in playback sample');
    stage='viewer-reconnect';
    const count=await viewer.page.evaluate(()=>window.reconnects);
    const reconnectStart=performance.now();
    await viewer.page.evaluate(async()=>{await window.room.simulateScenario('full-reconnect');});
    await viewer.page.waitForFunction(n=>window.reconnects>n&&window.room.state==='connected',count,{timeout:30000});
    const reconnectSignalMs=performance.now()-reconnectStart;
    await frame(viewer);
    const reconnectFrameMs=performance.now()-reconnectStart;
    await audio(viewer);
    return {profile:profileName,index,ok:true,hostReadyMs:ms(hostReadyMs),hostPublishMs:ms(published.publishMs),
      viewerSignalMs:ms(await viewer.page.evaluate(()=>window.signalMs)),firstFrameMs:ms(firstFrameMs),audioReadyMs:ms(audioReadyMs),hdReadyMs:ms(hdReadyMs),
      reconnectSignalMs:ms(reconnectSignalMs),reconnectFrameMs:ms(reconnectFrameMs),
      captureWidth:published.width,captureHeight:published.height,captureTier:liveEncodingTier(published),
      decodedWidth:after.width,decodedHeight:after.height,renderedFps:ms((total-dropped)/elapsed),droppedFrames:dropped,
      inboundKbps:bytes===null?null:ms(bytes*8/elapsed/1000),bitrateMethod:'rtp-byte-delta',
      packetLossDelta:delta(before.lost,after.lost),packetsReceivedDelta:delta(before.packets,after.packets),
      jitterMs:Number.isFinite(after.jitter)?ms(after.jitter*1000):null,freezeMs:delta(before.freeze,after.freeze)===null?null:ms(delta(before.freeze,after.freeze)*1000)};
  }catch(error){
    // Report only the error class; never echo signed URLs or raw ICE diagnostics.
    return {profile:profileName,index,ok:false,stage,errorClass:error?.name==='TimeoutError'?'timeout':'media-failure'};
  }finally{
    if(viewer)await viewer.context.close();
    if(host)await host.context.close();
    if(created)await admin.deleteRoom(room);
  }
}
async function freshMedia(c){
  const before=await c.page.evaluate(async()=>{
    const counts={};
    for(const kind of ['audio','video']){
      const entry=window.tracks['host:'+kind];
      const report=await entry?.track.getRTCStatsReport();
      const stat=Array.from(report?.values()||[]).find(x=>x.type==='inbound-rtp'&&(x.kind===kind||x.mediaType===kind));
      if(!stat||!Number.isFinite(stat.bytesReceived))throw Error('Missing inbound RTP');
      counts[kind]=stat.bytesReceived;
    }
    return counts;
  });
  await c.page.waitForFunction(async before=>{
    for(const kind of ['audio','video']){
      const report=await window.tracks['host:'+kind]?.track.getRTCStatsReport();
      const stat=Array.from(report?.values()||[]).find(x=>x.type==='inbound-rtp'&&(x.kind===kind||x.mediaType===kind));
      if(!stat||stat.bytesReceived<=before[kind])return false;
    }
    return true;
  },before,{timeout:15000});
  await frame(c);
}
async function reuseTrial(browser,origin,mode,index){
  const room='ci-reuse-'+randomUUID();
  let host,viewer,created=false,stage='create-room';
  const result={mode,index,ok:false};
  try{
    await service.createRoom(room);created=true;
    stage='join-host';
    host=await client(browser,origin,await service.generateHostToken(room,'host','host'),profiles.balanced);
    stage='capture-preview';
    result.captureMs=ms(await host.page.evaluate(async()=>{
      const start=performance.now();
      window.preview=await navigator.mediaDevices.getUserMedia({video:{width:{ideal:1280},height:{ideal:720}},audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}});
      window.ownedTracks=[...window.preview.getTracks()];
      if(window.preview.getVideoTracks().length!==1||window.preview.getAudioTracks().length!==1)throw Error('Missing preview');
      return performance.now()-start;
    }));
    stage='join-viewer';
    viewer=await client(browser,origin,await service.generateViewerToken(room,'viewer','viewer'),profiles.balanced);
    stage='publish';
    const start=performance.now();
    const published=await host.page.evaluate(async mode=>{
      const lk=window.LivekitClient, participant=window.room.localParticipant;
      const start=performance.now();
      if(mode==='reuse'){
        const clones=window.previewReuse.cloneRequestedPreviewTracks(window.preview,{camera:true,microphone:true});
        window.ownedTracks.push(...clones.map(x=>x.track));
        const settled=await Promise.allSettled(clones.map(async ({source,track})=>{
          const pub=await participant.publishTrack(track,source==='camera'?{source:lk.Track.Source.Camera,videoEncoding:lk.VideoPresets.h720.encoding,simulcast:true,degradationPreference:'balanced'}:{source:lk.Track.Source.Microphone});
          if(pub.track?.mediaStreamTrack!==track||track.readyState!=='live')throw Error('Clone identity mismatch');
        }));
        if(settled.some(x=>x.status==='rejected'))throw Error('Reuse publication failed');
      }else{
        window.preview.getTracks().forEach(t=>t.stop());
        await Promise.all([participant.setCameraEnabled(true,{resolution:lk.VideoPresets.h720.resolution}),participant.setMicrophoneEnabled(true)]);
      }
      window.preview.getTracks().forEach(t=>t.stop());
      const camera=participant.getTrackPublication(lk.Track.Source.Camera)?.track?.mediaStreamTrack;
      const microphone=participant.getTrackPublication(lk.Track.Source.Microphone)?.track?.mediaStreamTrack;
      if(camera?.readyState!=='live'||microphone?.readyState!=='live')throw Error('Publication not live');
      window.ownedTracks.push(camera,microphone);
      return {publishMs:performance.now()-start,originalsEnded:window.preview.getTracks().every(t=>t.readyState==='ended'),width:camera.getSettings().width??null,height:camera.getSettings().height??null};
    },mode);
    assert.ok(published.originalsEnded);
    result.publishMs=ms(published.publishMs);
    result.captureWidth=published.width;result.captureHeight=published.height;
    stage='remote-media';
    const [videoReady,audioReady]=await Promise.all([
      frame(viewer).then(()=>performance.now()-start),
      audio(viewer).then(()=>performance.now()-start)
    ]);
    result.remoteFrameMs=ms(videoReady);result.remoteAudioMs=ms(audioReady);
    await freshMedia(viewer);
    for(const source of ['camera','microphone']){
      stage=source+'-mute';
      await host.page.evaluate(async source=>{
        const p=window.room.localParticipant,lk=window.LivekitClient;
        if(source==='camera')await p.setCameraEnabled(false);else await p.setMicrophoneEnabled(false);
        const pub=p.getTrackPublication(source==='camera'?lk.Track.Source.Camera:lk.Track.Source.Microphone);
        if(!pub?.isMuted)throw Error('Local publication not muted');
      },source);
      await viewer.page.waitForFunction(source=>{
        const lk=window.LivekitClient,p=window.room.remoteParticipants.get('host');
        return p?.getTrackPublication(source==='camera'?lk.Track.Source.Camera:lk.Track.Source.Microphone)?.isMuted===true;
      },source,{timeout:15000});
      stage=source+'-unmute';
      await host.page.evaluate(async source=>{
        const p=window.room.localParticipant,lk=window.LivekitClient;
        if(source==='camera')await p.setCameraEnabled(true);else await p.setMicrophoneEnabled(true);
        const pub=p.getTrackPublication(source==='camera'?lk.Track.Source.Camera:lk.Track.Source.Microphone);
        const track=pub?.track?.mediaStreamTrack;
        if(!track||track.readyState!=='live'||pub.isMuted)throw Error('Unmute failed');
        window.ownedTracks.push(track);
      },source);
      await viewer.page.waitForFunction(source=>{
        const lk=window.LivekitClient,p=window.room.remoteParticipants.get('host');
        return p?.getTrackPublication(source==='camera'?lk.Track.Source.Camera:lk.Track.Source.Microphone)?.isMuted===false;
      },source,{timeout:15000});
      await freshMedia(viewer);
    }
    stage='disconnect-cleanup';
    await host.page.evaluate(async()=>{
      await window.room.disconnect();
      if(window.ownedTracks.some(t=>t.readyState!=='ended'))throw Error('Capture still live after disconnect');
    });
    await viewer.page.waitForFunction(()=>!window.room.remoteParticipants.has('host'),undefined,{timeout:15000});
    result.ok=true;result.muteUnmutePassed=true;result.ownedTracksEnded=true;
    return result;
  }catch(error){
    return {...result,stage,errorClass:error?.name==='TimeoutError'?'timeout':'media-failure'};
  }finally{
    if(host){
      try{await host.page.evaluate(async()=>{for(const track of window.ownedTracks||[])track.stop();await window.room?.disconnect();});}catch{}
      await host.context.close();
    }
    if(viewer)await viewer.context.close();
    if(created)await admin.deleteRoom(room);
  }
}
function percentile(values,p){const s=values.slice().sort((a,b)=>a-b);return s.length?s[Math.max(0,Math.ceil(p*s.length)-1)]:null;}
async function main(){
  let browser;
  const results=[];
  try{
    await new Promise(r=>server.listen(0,'127.0.0.1',r));
    const origin='http://127.0.0.1:'+server.address().port;
    browser=await chromium.launch({headless:true,args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--autoplay-policy=no-user-gesture-required']});
    if(reuseAcceptance){
      for(let i=0;i<3;i++)for(const mode of i%2?['reuse','control']:['control','reuse']){
        const result=await reuseTrial(browser,origin,mode,i+1);results.push(result);console.log('VANTA_CAPTURE_REUSE_TRIAL '+JSON.stringify(result));
      }
      for(const mode of ['control','reuse']){
        const rows=results.filter(r=>r.mode===mode),valid=rows.filter(r=>r.ok);
        console.log('VANTA_CAPTURE_REUSE_SUMMARY '+JSON.stringify({mode,attempts:rows.length,successful:valid.length,publishP50Ms:percentile(valid.map(r=>r.publishMs),.5),remoteFrameP50Ms:percentile(valid.map(r=>r.remoteFrameMs),.5),remoteAudioP50Ms:percentile(valid.map(r=>r.remoteAudioMs),.5)}));
      }
      assert.equal(results.filter(r=>r.ok).length,6,'Capture lifecycle acceptance failed');return;
    }
    // Alternate order to reduce warm-cache/order bias. Five measured joins per
    // profile is a smoke baseline, not a statistically robust field p95.
    for(let i=0;i<5;i++){
      for(const p of cloud?['balanced']:(i%2?['balanced','legacy']:['legacy','balanced'])){
        const result=await trial(browser,origin,p,i+1);
        results.push(result);console.log('VANTA_MEDIA_TRIAL '+JSON.stringify(result));
      }
    }
    const metrics=['hostReadyMs','hostPublishMs','viewerSignalMs','firstFrameMs','audioReadyMs','hdReadyMs','reconnectSignalMs','reconnectFrameMs','renderedFps','droppedFrames','inboundKbps'];
    for(const profile of Object.keys(profiles)){
      const rows=results.filter(r=>r.profile===profile),valid=rows.filter(r=>r.ok);
      const stats=Object.fromEntries(metrics.map(key=>{const values=valid.map(r=>r[key]).filter(Number.isFinite);return [key,{n:values.length,p50:percentile(values,.5),p95:percentile(values,.95)}];}));
      console.log('VANTA_MEDIA_SUMMARY '+JSON.stringify({profile,attempts:rows.length,successful:valid.length,metrics:stats}));
    }
    assert.equal(results.filter(r=>r.ok).length,cloud?5:10,'All isolated media trials must succeed');
  }finally{
    if(browser)await browser.close();
    await new Promise(r=>server.close(r));
  }
}
main().catch(()=>{console.error('Isolated media benchmark failed; inspect sanitized trial results');process.exitCode=1;});
