// Local-only browser transport integration. Never accepts a production URL.
import { createServer } from 'node:http';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { spawn } from 'node:child_process';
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
const html = '<!doctype html><html><body><script src="/sdk.js"></script></body></html>';
const server = createServer((req, res) => {
  if (req.url === '/sdk.js') {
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
  const { Room, RoomEvent } = sdk;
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
    const result = { video: 0, audio: 0, relay: false };
    for (const pc of pcs) {
      if (pc.connectionState === 'closed') continue;
      const report = await pc.getStats();
      for (const stat of report.values()) {
        if (stat.type !== 'inbound-rtp' || stat.isRemote) continue;
        const kind = stat.kind || stat.mediaType;
        if (kind === 'video') result.video += stat.framesDecoded || 0;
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
      const host = new Room({ adaptiveStream: false, dynacast: false });
      const viewer = new Room({ adaptiveStream: false });
      const options = { rtcConfig: { iceTransportPolicy: relay ? 'relay' : 'all' }, autoSubscribe: true };
      try {
        await host.connect(args.url, args.tokens[String(relay)].host, options);
        await host.localParticipant.setCameraEnabled(true);
        await host.localParticipant.setMicrophoneEnabled(true);
        const viewerStart = PCs.length;
        viewer.on(RoomEvent.TrackSubscribed, track => {
          const element = track.attach();
          element.autoplay = true;
          element.muted = true;
          element.style.width = '320px';
          document.body.appendChild(element);
        });
        await viewer.connect(args.url, args.tokens[String(relay)].viewer, options);
        const viewerStats = () => mediaStats(PCs.slice(viewerStart));
        const first = await until(async () => {
          const s = await viewerStats();
          return s.video > 5 && s.audio > 5 && (!relay || s.relay) ? s : null;
        }, relay ? 'TURN media with selected relay candidate' : 'direct media');
        results.push({ mode: relay ? 'forced TURN' : 'normal ICE', ...first });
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
      const timer = setTimeout(() => { ws.removeEventListener('message', onMessage); reject(new Error('Browser command timeout')); }, 240000);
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
  const result = await cdp('Runtime.evaluate', { expression: '(' + browserTest.toString() + ')(' + JSON.stringify({ url: lkUrl, tokens }) + ')', awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) {
    // Do not emit raw browser errors or token-bearing signaling URLs.
    const message = result.exceptionDetails.exception?.description?.split('\n')[0] || '';
    throw new Error(message.includes('Timed out:') ? message : 'Browser WebRTC integration failed (see test stage)');
  }
  if (!Array.isArray(result.result.value) || result.result.value.length !== 4) throw new Error('Incomplete transport results');
  console.log(JSON.stringify(result.result.value, null, 2));
} finally {
  ws?.close();
  if (browser && browser.exitCode === null) {
    browser.kill('SIGTERM');
    await Promise.race([new Promise(resolve => browser.once('exit', resolve)), sleep(2000)]);
  }
  await new Promise(resolve => server.close(resolve));
  await rm(profile, { recursive: true, force: true }).catch(() => {});
}
