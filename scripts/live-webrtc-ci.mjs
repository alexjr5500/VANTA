// Local-only browser transport integration. Never accepts a production URL.
import { createServer } from 'node:http';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import ts from 'typescript';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { AccessToken } from 'livekit-server-sdk';

const require = createRequire(import.meta.url);
const secret = process.env.LIVE_QA_SECRET;
if (!secret || !/^[a-f0-9]{64}$/.test(secret)) throw new Error('Disposable QA credentials required');
const lkUrl = 'ws://127.0.0.1:7880';
const bundle = await readFile(join(dirname(require.resolve('livekit-client')), 'livekit-client.umd.js'));
// Compile the actual application policy, not a duplicate test-only policy.
const qualitySource = await readFile(new URL('../frontend/src/lib/liveVideoQuality.ts', import.meta.url), 'utf8');
const qualityBundle = ts.transpileModule(qualitySource, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const qualityJs = '(function(){ const exports={}; const require=()=>window.LivekitClient; ' + qualityBundle + '; window.VantaLiveQuality=exports; })();';
const stageSource = await readFile(new URL('../frontend/src/components/live/liveStageLayout.ts', import.meta.url), 'utf8');
const stageBundle = ts.transpileModule(stageSource, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const stageJs = '(function(){ const exports={}; ' + stageBundle + '; window.VantaStageLayout=exports; })();';
const run = promisify(execFile);
let shaped = false;
async function shapeNetwork(enabled) {
  if (enabled) {
    await run('sudo', ['tc','qdisc','replace','dev','lo','root','tbf','rate','1200kbit','burst','32kb','latency','200ms']);
    shaped = true;
  } else if (shaped) {
    await run('sudo', ['tc','qdisc','del','dev','lo','root']);
    shaped = false;
  }
}
const roomPrefix = 'qa-' + randomUUID();
const tokens = {};
for (const relay of [false, true]) {
  const room = roomPrefix + (relay ? '-relay' : '-direct');
  const pair = {};
  for (const role of ['host', 'viewer']) {
    const token = new AccessToken('vanta_qa', secret, { identity: role, ttl: '5m' });
    token.addGrant({ room, roomJoin: true, canPublish: role === 'host', canSubscribe: true });
    pair[role] = await token.toJwt();
  }
  tokens[String(relay)] = pair;
}
const groupTokens = {};
for (const identity of ['host', 'guest1', 'guest2', 'guest3', 'guest4', 'observer']) {
  const token = new AccessToken('vanta_qa', secret, { identity, ttl: '15m' });
  token.addGrant({ room: roomPrefix + '-stage', roomJoin: true, canPublish: identity !== 'observer', canSubscribe: true });
  groupTokens[identity] = await token.toJwt();
}
const html = '<!doctype html><html><body><script src="/sdk.js"></script><script src="/quality.js"></script><script src="/stage.js"></script></body></html>';
const server = createServer(async (req, res) => {
  if (req.url === '/stage.js') {
    res.writeHead(200, { 'Content-Type': 'application/javascript' }); res.end(stageJs);
  } else if (req.url === '/quality.js') {
    res.writeHead(200, { 'Content-Type': 'application/javascript' });
    res.end(qualityJs);
  } else if (req.method === 'POST' && (req.url === '/qa/limit' || req.url === '/qa/restore')) {
    // Only the isolated CI browser may request these two fixed operations.
    try { await shapeNetwork(req.url === '/qa/limit'); res.writeHead(204); }
    catch { res.writeHead(500); }
    res.end();
  } else if (req.url === '/sdk.js') {
    res.writeHead(200, { 'Content-Type': 'application/javascript' });
    res.end(bundle);
  } else {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(html);
  }
});
const profile = await mkdtemp(join(tmpdir(), 'vanta-webrtc-'));
let browser, ws;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function browserTest(args) {
  const sdk = window.LivekitClient;
  if (!sdk?.Room) throw new Error('LiveKit browser SDK unavailable');
  const { Room, RoomEvent, VideoQuality } = sdk;
  const policy = window.VantaLiveQuality;
  if (!policy) throw new Error('Application quality policy unavailable');
  const PCs = [];
  const NativePC = window.RTCPeerConnection;
  window.RTCPeerConnection = class extends NativePC {
    constructor(...args) { super(...args); PCs.push(this); }
  };
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  async function until(check, label, timeout = 45000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
      const result = await check();
      if (result) return result;
      await sleep(250);
    }
    throw new Error('Timed out: ' + label);
  }
  async function mediaStats(pcs) {
    const result = { video: 0, audio: 0, relay: false, videoBytes: 0, width: 0, height: 0 };
    for (const pc of pcs) {
      if (pc.connectionState === 'closed') continue;
      const report = await pc.getStats();
      for (const stat of report.values()) {
        if (stat.type !== 'inbound-rtp' || stat.isRemote) continue;
        const kind = stat.kind || stat.mediaType;
        if (kind === 'video') {
          result.video += stat.framesDecoded || 0;
          result.videoBytes += stat.bytesReceived || 0;
          if ((stat.frameWidth || 0) * (stat.frameHeight || 0) > result.width * result.height) {
            result.width = stat.frameWidth || 0;
            result.height = stat.frameHeight || 0;
          }
        }
        if (kind === 'audio') result.audio += stat.packetsReceived || 0;
        const transport = report.get(stat.transportId);
        const pair = report.get(transport?.selectedCandidatePairId);
        const candidate = report.get(pair?.localCandidateId);
        if (candidate?.candidateType === 'relay' && pair?.state === 'succeeded') result.relay = true;
      }
    }
    return result;
  }
  const results = [];
  try {
    for (const relay of [false, true]) {
      PCs.length = 0;
      const host = new Room({
        ...policy.LIVE_VIDEO_ROOM_OPTIONS,
        videoCaptureDefaults: { resolution: { width: 1280, height: 720, frameRate: 30 } },
        publishDefaults: { ...policy.LIVE_VIDEO_PUBLISH_OPTIONS, videoEncoding: policy.liveEncodingForCapture(1280, 720) },
      });
      const viewer = new Room(policy.LIVE_VIDEO_ROOM_OPTIONS);
      const display = document.createElement('video');
      display.autoplay = true; display.muted = true; display.playsInline = true;
      display.style.width = '360px'; display.style.height = '640px';
      display.style.objectFit = policy.LIVE_FULL_FRAME_FIT.includes('object-contain') ? 'contain' : 'cover';
      document.body.appendChild(display);
      let cameraPublication;
      const media = new MediaStream();
      display.srcObject = media;
      const options = { rtcConfig: { iceTransportPolicy: relay ? 'relay' : 'all' }, autoSubscribe: true };
      try {
        await host.connect(args.url, args.tokens[String(relay)].host, options);
        await host.localParticipant.setCameraEnabled(true);
        await host.localParticipant.setMicrophoneEnabled(true);
        const viewerStart = PCs.length;
        viewer.on(RoomEvent.TrackSubscribed, (track, publication) => {
          // Same raw MediaStream rendering contract as VANTA, not SDK attach().
          if (track.kind === 'video') cameraPublication = publication;
          if (!media.getTracks().includes(track.mediaStreamTrack)) media.addTrack(track.mediaStreamTrack);
          void display.play().catch(() => {});
        });
        viewer.on(RoomEvent.TrackUnsubscribed, track => {
          if (media.getTracks().includes(track.mediaStreamTrack)) media.removeTrack(track.mediaStreamTrack);
        });
        await viewer.connect(args.url, args.tokens[String(relay)].viewer, options);
        const viewerStats = () => mediaStats(PCs.slice(viewerStart));
        const first = await until(async () => {
          const s = await viewerStats();
          return s.video > 5 && s.audio > 5 && (!relay || s.relay) ? s : null;
        }, relay ? 'TURN media with selected relay candidate' : 'direct media');
        results.push({ mode: relay ? 'forced TURN' : 'normal ICE', ...first });
        if (!relay) {
          const sample = async () => {
            const start = performance.now();
            const a = await viewerStats();
            await sleep(2500);
            const b = await viewerStats();
            return { ...b, bitrateKbps: Math.round((b.videoBytes - a.videoBytes) * 8 / (performance.now() - start)), decodedDuringSample: b.video - a.video, audioDuringSample: b.audio - a.audio };
          };
          const high = await until(async () => {
            const s = await viewerStats();
            return s.width >= 1280 && s.height >= 720 && display.videoWidth >= 1280 && display.videoHeight >= 720 && cameraPublication ? s : null;
          }, 'native 720p reception');
          if (getComputedStyle(display).objectFit !== 'contain') throw new Error('Camera frame is cropped');
          const highSample = await sample();
          if (highSample.bitrateKbps <= 0 || highSample.decodedDuringSample <= 5) throw new Error('No sustained HD video');
          results.push({ mode: 'HD full-frame reception', ...highSample, displayWidth: display.videoWidth, displayHeight: display.videoHeight, fit: getComputedStyle(display).objectFit });
          cameraPublication.setVideoQuality(VideoQuality.LOW);
          await until(async () => {
            const s = await viewerStats();
            return s.width > 0 && s.height > 0 && s.width < high.width && s.height < high.height ? s : null;
          }, 'lower simulcast layer');
          results.push({ mode: 'lower simulcast layer', ...await sample() });
          cameraPublication.setVideoQuality(VideoQuality.HIGH);
          await until(async () => {
            const s = await viewerStats();
            return s.width >= 1280 && s.height >= 720 ? s : null;
          }, 'HD layer restored');
          results.push({ mode: 'HD layer restored', ...await sample() });
          try {
            const limited = await fetch('/qa/limit', { method: 'POST' });
            if (!limited.ok) throw new Error('Network shaping unavailable');
            await sleep(8000);
            const constrained = await sample();
            if (constrained.decodedDuringSample <= 0 || constrained.audioDuringSample <= 0) throw new Error('Media stalled under constrained link');
            results.push({ mode: '1200 kbit shared loopback bottleneck', ...constrained });
          } finally {
            const restored = await fetch('/qa/restore', { method: 'POST' });
            if (!restored.ok) throw new Error('Network restore failed');
          }
          await until(async () => {
            const s = await viewerStats();
            return s.width >= 1280 && s.height >= 720 ? s : null;
          }, 'HD recovery after link restoration');
          const restored = await sample();
          if (restored.decodedDuringSample <= 5 || restored.audioDuringSample <= 5) throw new Error('Media did not recover');
          results.push({ mode: 'network restored', ...restored });
        }
        // Trigger the SDK's real signal recovery path; verify decoded media
        // continues after the Reconnected event, not just the UI state.
        let reconnected = false;
        viewer.on(RoomEvent.Reconnected, () => { reconnected = true; });
        await viewer.simulateScenario('signal-reconnect');
        await until(() => reconnected && viewer.state === 'connected', 'signal reconnect');
        const baseline = await viewerStats();
        const recovered = await until(async () => {
          const s = await viewerStats();
          return s.video > baseline.video + 5 && s.audio > baseline.audio + 5 && (!relay || s.relay) ? s : null;
        }, 'media recovery after reconnect');
        results.push({ mode: relay ? 'TURN reconnect' : 'normal reconnect', ...recovered });
      } finally {
        await Promise.allSettled([viewer.disconnect(), host.disconnect()]);
        document.querySelectorAll('audio,video').forEach(el => el.remove());
      }
    }
    // Five real publishing participants and a separate read-only viewer.
    // Validate actual decoded frames and audio packets per track, not just
    // participant counts, while adding guests one at a time.
    const layout = window.VantaStageLayout;
    if (!layout) throw new Error('Stage geometry unavailable');
    const publishers = [];
    const observer = new Room(policy.LIVE_VIDEO_ROOM_OPTIONS);
    const identities = ['host', 'guest1', 'guest2', 'guest3', 'guest4'];
    const stage = document.createElement('div');
    stage.style.cssText = 'display:grid;gap:4px;position:relative;';
    document.body.appendChild(stage);
    const elements = new Map();
    const tracks = new Map();
    observer.on(RoomEvent.TrackSubscribed, (track, publication, participant) => {
      const key = participant.identity;
      if (!elements.has(key)) {
        const el = document.createElement('video');
        el.autoplay = true; el.muted = true; el.playsInline = true;
        el.style.cssText = 'width:100%;height:100%;min-width:0;min-height:0;object-fit:contain;';
        el.srcObject = new MediaStream();
        elements.set(key, el); stage.appendChild(el);
      }
      const el = elements.get(key);
      if (!el.srcObject.getTracks().includes(track.mediaStreamTrack)) el.srcObject.addTrack(track.mediaStreamTrack);
      tracks.set(key + ':' + track.kind, track);
      void el.play().catch(() => {});
    });
    async function perTrack(identity) {
      const pair = {};
      for (const kind of ['video', 'audio']) {
        const track = tracks.get(identity + ':' + kind);
        if (!track) return null;
        const report = await track.getRTCStatsReport();
        const inbound = [...(report?.values() || [])].filter(s => s.type === 'inbound-rtp' && !s.isRemote);
        pair[kind] = inbound.reduce((sum, s) => sum + (kind === 'video' ? (s.framesDecoded || 0) : (s.packetsReceived || 0)), 0);
      }
      return pair;
    }
    function verifyGeometry(count, width, height) {
      const spec = layout.stageLayoutFor(count);
      stage.style.width = width + 'px'; stage.style.height = height + 'px';
      // The real grid renderer stacks two tiles below the sm breakpoint.
      const mobileSplit = count === 2 && width < 640;
      stage.style.gridTemplateColumns = mobileSplit ? 'minmax(0,1fr)' : spec.columns;
      stage.style.gridTemplateRows = mobileSplit ? 'repeat(2,minmax(0,1fr))' : spec.rows;
      stage.style.gridTemplateAreas = mobileSplit ? '"host" "g1"' : spec.areas.join(' ');
      const rect = stage.getBoundingClientRect();
      const boxes = [];
      for (let i = 0; i < count; i++) {
        const el = elements.get(identities[i]);
        el.style.gridArea = i === 0 ? spec.hostArea : spec.guestAreas[i - 1];
        const b = el.getBoundingClientRect();
        if (b.width <= 0 || b.height <= 0 || b.left < rect.left - 1 || b.top < rect.top - 1 || b.right > rect.right + 1 || b.bottom > rect.bottom + 1) throw new Error('Invalid stage tile geometry');
        if (boxes.some(o => Math.min(o.right,b.right) - Math.max(o.left,b.left) > 1 && Math.min(o.bottom,b.bottom) - Math.max(o.top,b.top) > 1)) throw new Error('Stage tiles overlap');
        boxes.push(b);
      }
    }
    try {
      await observer.connect(args.url, args.groupTokens.observer, { autoSubscribe: true });
      for (const identity of identities) {
        const publisher = new Room({
          ...policy.LIVE_VIDEO_ROOM_OPTIONS,
          videoCaptureDefaults: { resolution: { width: 640, height: 360, frameRate: 15 } },
          publishDefaults: { ...policy.LIVE_VIDEO_PUBLISH_OPTIONS, videoEncoding: policy.liveEncodingForCapture(640, 360) },
        });
        publishers.push(publisher);
        await publisher.connect(args.url, args.groupTokens[identity], { autoSubscribe: false });
        await publisher.localParticipant.setCameraEnabled(true);
        await publisher.localParticipant.setMicrophoneEnabled(true);
        const expected = identities.slice(0, publishers.length);
        await until(async () => {
          const values = await Promise.all(expected.map(perTrack));
          return values.every(v => v && v.video > 3 && v.audio > 5) && expected.every(id => elements.get(id)?.videoWidth > 0);
        }, 'simultaneous guest media ' + publishers.length);
        verifyGeometry(publishers.length, 360, 640);
        verifyGeometry(publishers.length, 960, 540);
        results.push({ mode: 'stage layout and media', participants: publishers.length, portrait: true, landscape: true });
      }
      const before = await Promise.all(identities.map(perTrack));
      await sleep(3000);
      const after = await Promise.all(identities.map(perTrack));
      const deltas = identities.map((identity, i) => ({ identity, videoFrames: after[i].video - before[i].video, audioPackets: after[i].audio - before[i].audio }));
      if (deltas.some(d => d.videoFrames <= 3 || d.audioPackets <= 5)) throw new Error('Concurrent stage media stalled');
      results.push({ mode: 'five-person simultaneous media', tracks: deltas });
      await publishers[publishers.length - 1].disconnect();
      await until(() => !observer.remoteParticipants.has('guest4'), 'guest leave');
      elements.get('guest4')?.remove(); elements.delete('guest4');
      verifyGeometry(4, 360, 640);
      results.push({ mode: 'guest left and stage shrank', participants: 4 });
    } finally {
      await Promise.allSettled([observer.disconnect(), ...publishers.map(p => p.disconnect())]);
      stage.remove();
    }
    return results;
  } finally { window.RTCPeerConnection = NativePC; }
}

try {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const pageUrl = 'http://127.0.0.1:' + server.address().port;
  browser = spawn(process.env.CHROME_BIN || 'google-chrome', [
    '--headless=new', '--no-sandbox', '--disable-dev-shm-usage',
    '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
    '--autoplay-policy=no-user-gesture-required', '--remote-debugging-port=0',
    '--user-data-dir=' + profile, pageUrl
  ], { stdio: 'ignore' });
  browser.on('error', () => {});
  let port;
  for (let i = 0; i < 100; i++) {
    try { port = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]; break; } catch { await sleep(200); }
  }
  if (!port) throw new Error('Chrome failed to start');
  let tab;
  for (let i = 0; i < 100; i++) {
    const pages = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
    tab = pages.find(p => p.type === 'page' && p.url.startsWith(pageUrl));
    if (tab) break;
    await sleep(200);
  }
  if (!tab) throw new Error('QA browser page unavailable');
  ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }); });
  let id = 0;
  function cdp(method, params) {
    const requestId = ++id;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { ws.removeEventListener('message', onMessage); reject(new Error('Browser command timeout')); }, 420000);
      function onMessage(event) {
        const msg = JSON.parse(event.data);
        if (msg.id !== requestId) return;
        clearTimeout(timer);
        ws.removeEventListener('message', onMessage);
        if (msg.error) reject(new Error('Browser command failed: ' + method));
        else resolve(msg.result);
      }
      ws.addEventListener('message', onMessage);
      ws.send(JSON.stringify({ id: requestId, method, params }));
    });
  }
  let ready = false;
  for (let i = 0; i < 100; i++) {
    const result = await cdp('Runtime.evaluate', { expression: 'Boolean(window.LivekitClient?.Room)', returnByValue: true });
    if (result.result.value === true) { ready = true; break; }
    await sleep(200);
  }
  if (!ready) throw new Error('Browser SDK did not load');
  const result = await cdp('Runtime.evaluate', { expression: '(' + browserTest.toString() + ')(' + JSON.stringify({ url: lkUrl, tokens, groupTokens }) + ')', awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) {
    // Do not emit raw browser errors or token-bearing signaling URLs.
    const message = result.exceptionDetails.exception?.description?.split('\n')[0] || '';
    throw new Error(message.includes('Timed out:') ? message : 'Browser WebRTC integration failed (see test stage)');
  }
  if (!Array.isArray(result.result.value) || result.result.value.length !== 16) throw new Error('Incomplete transport results');
  console.log(JSON.stringify(result.result.value, null, 2));
} finally {
  await shapeNetwork(false).catch(() => {});
  ws?.close();
  if (browser && browser.exitCode === null) {
    browser.kill('SIGTERM');
    await Promise.race([new Promise(resolve => browser.once('exit', resolve)), sleep(2000)]);
  }
  await new Promise(resolve => server.close(resolve));
  await rm(profile, { recursive: true, force: true }).catch(() => {});
}
