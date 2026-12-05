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
import { AccessToken, RoomServiceClient } from 'livekit-server-sdk';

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
const chromeCss = (await readFile(new URL('../frontend/src/components/live/liveRoomChrome.module.css', import.meta.url), 'utf8')).replace(/:global\(([^)]+)\)/g, '$1');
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
const suspensionRoom = roomPrefix + '-suspension';
const suspensionIdentity = 'suspension-guest';
const roomService = new RoomServiceClient('http://127.0.0.1:7880', 'vanta_qa', secret);
async function suspensionToken(identity, publish, ttl = '2m') {
  const token = new AccessToken('vanta_qa', secret, { identity, ttl });
  token.addGrant({ room: suspensionRoom, roomJoin: true, canPublish: publish, canPublishData: publish, canSubscribe: true, hidden: !publish });
  return token.toJwt();
}
const suspensionTokens = {
  host: await suspensionToken('suspension-host', true),
  oldGuest: await suspensionToken(suspensionIdentity, true, '15m'),
  viewer: await suspensionToken(suspensionIdentity, false, '15m'),
};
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
// A bounded, independent room for simultaneous read-only audience measurements.
const audienceTokens = {};
for (const identity of ['host', ...Array.from({ length: 6 }, (_, i) => 'viewer' + i)]) {
  const token = new AccessToken('vanta_qa', secret, { identity, ttl: '15m' });
  token.addGrant({ room: roomPrefix + '-audience', roomJoin: true, canPublish: identity === 'host', canSubscribe: true });
  audienceTokens[identity] = await token.toJwt();
}
const html = '<!doctype html><html><body><script src="/sdk.js"></script><script src="/quality.js"></script><script src="/stage.js"></script></body></html>';
const server = createServer(async (req, res) => {
  if (req.url === '/stage.js') {
    res.writeHead(200, { 'Content-Type': 'application/javascript' }); res.end(stageJs);
  } else if (req.url === '/quality.js') {
    res.writeHead(200, { 'Content-Type': 'application/javascript' });
    res.end(qualityJs);
  } else if (req.method === 'POST' && req.url === '/qa/suspension/evict') {
    try {
      await roomService.removeParticipant(suspensionRoom, suspensionIdentity, { revokeTokenTs: BigInt(Math.floor(Date.now() / 1000) + 1) });
      const participants = await roomService.listParticipants(suspensionRoom);
      if (participants.some(p => p.identity === suspensionIdentity)) throw new Error('participant remains');
      res.writeHead(204);
    } catch { res.writeHead(500); }
    res.end();
  } else if (req.method === 'GET' && req.url === '/qa/suspension/permissions') {
    try {
      const p = (await roomService.listParticipants(suspensionRoom)).find(p => p.identity === suspensionIdentity);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(p ? { present: true, canPublish: p.permission?.canPublish, canPublishData: p.permission?.canPublishData, tracks: p.tracks?.length ?? 0 } : { present: false }));
    } catch { res.writeHead(500); res.end(); }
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

// Exercise the real shared CSS in disposable browser geometry fixtures. These
// are geometry checks, not a rendered Next.js application or device IME test.
function checkRoomChrome(css, scenario) {
  const style = document.createElement('style');
  style.textContent = css + '\n*{box-sizing:border-box} body{margin:0}';
  document.head.appendChild(style);
  const root = document.createElement('div');
  root.className = scenario.keyboard ? 'vanta-keyboard-overlap' : '';
  root.style.cssText = 'position:absolute;inset:0;overflow:hidden;';
  root.style.setProperty('--vanta-kb', scenario.overlap + 'px');
  root.style.setProperty('--vanta-vh-offset', scenario.offset + 'px');
  root.style.setProperty('--vanta-edge-safe-top', scenario.safeTop + 'px');
  root.style.setProperty('--vanta-visible-safe-bottom', scenario.safeBottom + 'px');
  root.style.setProperty('--vanta-edge-safe-left', scenario.safeLeft + 'px');
  root.style.setProperty('--vanta-edge-safe-right', scenario.safeRight + 'px');
  root.innerHTML = '<div class="chrome"><header class="header"><div style="height:44px">Host</div><div style="height:52px">Controls</div></header><div class="dock"><div class="activity"><div class="feedColumn"><div style="height:32px;flex-shrink:0">Pinned</div><div class="feed"><div style="height:42px">Message</div><div style="height:42px">Message</div><div style="height:42px">Message</div></div></div><div class="rail"><button style="width:44px;height:58px;flex-shrink:0">Like</button><button style="width:44px;height:58px;flex-shrink:0">Chat</button><button style="width:44px;height:58px;flex-shrink:0">Gift</button><button style="width:44px;height:58px;flex-shrink:0">Share</button></div></div><div class="composer" style="height:56px"><input style="width:100%;height:100%"></div></div></div>';
  document.body.appendChild(root);
  const rect = selector => root.querySelector(selector).getBoundingClientRect();
  const within = (a, b) => a.left >= b.left - 1 && a.right <= b.right + 1 && a.top >= b.top - 1 && a.bottom <= b.bottom + 1;
  const assert = (ok, why) => { if (!ok) throw new Error('Room chrome ' + scenario.name + ': ' + why); };
  try {
    const surface = rect('.chrome'), composer = rect('.composer'), header = rect('.header');
    assert(within(composer, surface), 'composer outside viewport');
    assert(header.bottom <= composer.top + 1, 'header overlaps composer');
    assert(composer.bottom <= innerHeight - scenario.overlap - scenario.safeBottom + 1, 'composer behind IME or safe inset');
    assert(composer.left >= scenario.safeLeft && composer.right <= innerWidth - scenario.safeRight, 'horizontal safe area');
    if (!scenario.keyboard) {
      const activity = rect('.activity'), rail = rect('.rail'), feed = rect('.feedColumn');
      assert(activity.bottom <= composer.top + 1, 'activity overlaps composer');
      assert(feed.bottom <= rail.top + 1 || feed.right <= rail.left + 1, 'feed overlaps controls');
    }
    root.innerHTML = '<div class="sheet"><section class="sheetPanel" style="height:900px;width:100%;overflow:auto"><div style="height:1000px">Long panel</div></section></div>';
    assert(rect('.sheetPanel').bottom <= innerHeight - scenario.overlap + 1, 'sheet behind IME');
    assert(rect('.sheetPanel').top >= scenario.offset + scenario.safeTop, 'sheet covers safe top');
    return { mode: 'room chrome geometry', scenario: scenario.name, width: innerWidth, height: innerHeight, passed: true };
  } finally { root.remove(); style.remove(); }
}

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
        const joinStarted = performance.now();
        await viewer.connect(args.url, args.tokens[String(relay)].viewer, options);
        const connectMs = Math.round(performance.now() - joinStarted);
        const viewerStats = () => mediaStats(PCs.slice(viewerStart));
        await until(async () => (await viewerStats()).video > 0, 'first decoded frame');
        // Polling-based upper-bound observation, not an exact presentation timestamp.
        const firstDecodedObservedMs = Math.round(performance.now() - joinStarted);
        const first = await until(async () => {
          const s = await viewerStats();
          return s.video > 5 && s.audio > 5 && (!relay || s.relay) ? s : null;
        }, relay ? 'TURN media with selected relay candidate' : 'direct media');
        results.push({ mode: relay ? 'forced TURN' : 'normal ICE', connectMs, firstDecodedObservedMs, usableMediaObservedMs: Math.round(performance.now() - joinStarted), ...first });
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
    // Six real read-only subscribers with one publisher, independent of the stage test.
    const audienceHost = new Room({
      ...policy.LIVE_VIDEO_ROOM_OPTIONS,
      videoCaptureDefaults: { resolution: { width: 640, height: 360, frameRate: 15 } },
      publishDefaults: { ...policy.LIVE_VIDEO_PUBLISH_OPTIONS, videoEncoding: policy.liveEncodingForCapture(640, 360) },
    });
    const audience = [];
    async function audienceStats(entry) {
      const video = entry.tracks.get('video'), audio = entry.tracks.get('audio');
      if (!video || !audio) return null;
      const [v, a] = await Promise.all([video.getRTCStatsReport(), audio.getRTCStatsReport()]);
      const inbound = report => [...(report?.values() || [])].filter(s => s.type === 'inbound-rtp' && !s.isRemote);
      return {
        frames: inbound(v).reduce((sum, s) => sum + (s.framesDecoded || 0), 0),
        videoBytes: inbound(v).reduce((sum, s) => sum + (s.bytesReceived || 0), 0),
        audioPackets: inbound(a).reduce((sum, s) => sum + (s.packetsReceived || 0), 0),
      };
    }
    try {
      await audienceHost.connect(args.url, args.audienceTokens.host, { autoSubscribe: false });
      await audienceHost.localParticipant.setCameraEnabled(true);
      await audienceHost.localParticipant.setMicrophoneEnabled(true);
      for (let i = 0; i < 6; i++) {
        const room = new Room(policy.LIVE_VIDEO_ROOM_OPTIONS);
        const entry = { room, identity: 'viewer' + i, tracks: new Map() };
        room.on(RoomEvent.TrackSubscribed, track => entry.tracks.set(track.kind, track));
        room.on(RoomEvent.TrackUnsubscribed, track => { if (entry.tracks.get(track.kind) === track) entry.tracks.delete(track.kind); });
        audience.push(entry);
      }
      const batchStart = performance.now();
      await Promise.all(audience.map(async entry => {
        const start = performance.now();
        await entry.room.connect(args.url, args.audienceTokens[entry.identity], { autoSubscribe: true });
        entry.connectMs = Math.round(performance.now() - start);
        await until(async () => {
          const s = await audienceStats(entry);
          return s && s.frames > 5 && s.audioPackets > 5;
        }, 'audience usable media ' + entry.identity);
        entry.usableMediaObservedMs = Math.round(performance.now() - start);
      }));
      const allReadyMs = Math.round(performance.now() - batchStart);
      const before = await Promise.all(audience.map(audienceStats));
      const sampleStart = performance.now();
      await sleep(3000);
      const after = await Promise.all(audience.map(audienceStats));
      const durationMs = performance.now() - sampleStart;
      const measurements = audience.map((entry, i) => ({
        identity: entry.identity, connectMs: entry.connectMs, usableMediaObservedMs: entry.usableMediaObservedMs,
        frames: after[i].frames - before[i].frames, audioPackets: after[i].audioPackets - before[i].audioPackets,
        videoKbps: Math.round((after[i].videoBytes - before[i].videoBytes) * 8 / durationMs),
      }));
      if (measurements.some(v => v.frames <= 3 || v.audioPackets <= 5 || v.videoKbps <= 0)) throw new Error('Concurrent audience media stalled');
      results.push({ mode: 'six simultaneous audience viewers', allReadyMs, durationMs: Math.round(durationMs), aggregateVideoKbps: measurements.reduce((sum, v) => sum + v.videoKbps, 0), viewers: measurements });
    } finally {
      await Promise.allSettled([...audience.map(entry => entry.room.disconnect()), audienceHost.disconnect()]);
    }
    return results;
  } finally { window.RTCPeerConnection = NativePC; }
}

// Separate actual-provider probe: deliberately report stale-token replay rather
// than claiming that self-hosted LiveKit invalidates its JWT on eviction.
async function suspensionBrowserProbe(args) {
  const { Room, RoomEvent } = window.LivekitClient;
  const host = new Room(), guest = new Room(), replay = new Room(), viewer = new Room();
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  const wait = async (predicate, name) => {
    for (let i = 0; i < 60; i++) { if (await predicate()) return; await delay(250); }
    throw new Error('Suspension probe: ' + name);
  };
  const evict = async () => {
    if (!(await fetch('/qa/suspension/evict', { method: 'POST' })).ok) throw new Error('Suspension probe: provider eviction failed');
  };
  const permissions = async () => {
    const res = await fetch('/qa/suspension/permissions');
    if (!res.ok) throw new Error('Suspension probe: permission query failed');
    return res.json();
  };
  try {
    await host.connect(args.url, args.tokens.host);
    await guest.connect(args.url, args.tokens.oldGuest);
    await guest.localParticipant.setCameraEnabled(true);
    await wait(async () => (await permissions()).tracks > 0, 'guest never published');
    let disconnected = false;
    guest.on(RoomEvent.Disconnected, () => { disconnected = true; });
    await evict();
    await wait(() => disconnected && guest.state === 'disconnected', 'guest transport remained connected');
    let cachedTokenReplayAccepted = false;
    try { await replay.connect(args.url, args.tokens.oldGuest); cachedTokenReplayAccepted = true; } catch { /* provider rejected replay */ }
    if (cachedTokenReplayAccepted) {
      await evict();
      await wait(() => replay.state === 'disconnected', 'replayed transport remained connected');
    }
    await viewer.connect(args.url, args.tokens.viewer);
    const p = await permissions();
    if (!p.present || p.canPublish !== false || p.canPublishData !== false) throw new Error('Suspension probe: fresh viewer is not subscribe-only');
    try { await viewer.localParticipant.setCameraEnabled(true); } catch { /* expected */ }
    const after = await permissions();
    if (after.tracks !== 0) throw new Error('Suspension probe: read-only user published media');
    return { existingPublisherEvicted: true, cachedTokenReplayAccepted, replayEvictedIfAccepted: cachedTokenReplayAccepted, freshViewerPublishingDenied: true, freshViewerDataPublishingDenied: true };
  } finally { await Promise.allSettled([viewer.disconnect(), replay.disconnect(), guest.disconnect(), host.disconnect()]); }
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
  const geometry = [];
  for (const scenario of [
    { name: 'narrow portrait', width: 320, height: 568, keyboard: false, overlap: 0, offset: 0, safeTop: 24, safeBottom: 24, safeLeft: 0, safeRight: 0 },
    { name: 'landscape notches', width: 844, height: 390, keyboard: false, overlap: 0, offset: 0, safeTop: 0, safeBottom: 16, safeLeft: 42, safeRight: 42 },
    { name: 'overlay keyboard', width: 360, height: 740, keyboard: true, overlap: 310, offset: 0, safeTop: 24, safeBottom: 0, safeLeft: 0, safeRight: 0 },
    { name: 'panned keyboard', width: 360, height: 740, keyboard: true, overlap: 250, offset: 60, safeTop: 0, safeBottom: 0, safeLeft: 0, safeRight: 0 },
    { name: 'adjustResize keyboard', width: 360, height: 350, keyboard: false, overlap: 0, offset: 0, safeTop: 24, safeBottom: 0, safeLeft: 0, safeRight: 0 },
  ]) {
    await cdp('Emulation.setDeviceMetricsOverride', { width: scenario.width, height: scenario.height, deviceScaleFactor: 1, mobile: false });
    const check = await cdp('Runtime.evaluate', { expression: '(' + checkRoomChrome.toString() + ')(' + JSON.stringify(chromeCss) + ',' + JSON.stringify(scenario) + ')', returnByValue: true });
    if (check.exceptionDetails || !check.result.value?.passed) throw new Error(check.exceptionDetails?.exception?.description?.split('\n')[0] || 'Room chrome geometry failed');
    geometry.push(check.result.value);
  }
  await cdp('Emulation.clearDeviceMetricsOverride', {});
  console.log(JSON.stringify(geometry, null, 2));
  const result = await cdp('Runtime.evaluate', { expression: '(' + browserTest.toString() + ')(' + JSON.stringify({ url: lkUrl, tokens, groupTokens, audienceTokens }) + ')', awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) {
    // Do not emit raw browser errors or token-bearing signaling URLs.
    const message = result.exceptionDetails.exception?.description?.split('\n')[0] || '';
    throw new Error(message.includes('Timed out:') ? message : 'Browser WebRTC integration failed (see test stage)');
  }
  if (!Array.isArray(result.result.value) || result.result.value.length !== 17) throw new Error('Incomplete transport results');
  console.log(JSON.stringify(result.result.value, null, 2));
  const probe = await cdp('Runtime.evaluate', { expression: '(' + suspensionBrowserProbe.toString() + ')(' + JSON.stringify({ url: lkUrl, tokens: suspensionTokens }) + ')', awaitPromise: true, returnByValue: true });
  if (probe.exceptionDetails || !probe.result.value?.existingPublisherEvicted) throw new Error('Real LiveKit suspension probe failed');
  console.log('SUSPENSION_PROVIDER_PROBE ' + JSON.stringify(probe.result.value));
  if (probe.result.value.cachedTokenReplayAccepted) console.warn('Strict revocation is not supported by this disposable provider; cached privileged-token replay remains a release blocker.');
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
