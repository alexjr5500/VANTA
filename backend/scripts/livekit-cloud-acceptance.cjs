// Explicitly authorized isolated Cloud project; no VANTA database or production accounts.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { randomUUID } = require('node:crypto');

assert.equal(process.env.GITHUB_ACTIONS, 'true');
assert.equal(process.env.VANTA_LIVEKIT_CLOUD_ACCEPTANCE, 'yes');
function cloudHost(value) {
  let u;
  try { u = new URL(value || ''); } catch { throw new Error('Dedicated direct Cloud project URL required'); }
  assert.ok(['https:', 'wss:'].includes(u.protocol) && /^[a-z0-9-]+\.livekit\.cloud$/i.test(u.hostname) && !u.username && !u.password && !u.port && u.pathname === '/' && !u.search && !u.hash, 'Dedicated direct Cloud HTTPS or WSS project URL required');
  // Compare canonical HTTPS origins, not the supplied scheme.
  return 'https://' + u.hostname.toLowerCase();
}
const testHost = cloudHost(process.env.LIVEKIT_HOST);
const productionHost = cloudHost(process.env.VANTA_LIVEKIT_PRODUCTION_HOST);
assert.notEqual(testHost, productionHost, 'Refusing production Cloud project');
// Both the service and the administrative SDK must receive an HTTPS URL.
process.env.LIVEKIT_HOST = testHost;
assert.ok(process.env.LIVEKIT_API_KEY && process.env.LIVEKIT_API_SECRET, 'Dedicated environment-scoped test credentials required');
assert.equal(process.env.DATABASE_URL, undefined, 'Cloud acceptance does not use a VANTA database');
const signal = testHost.replace(/^https:/, 'wss:');
const tools = process.env.VANTA_LIVE_BROWSER_PATH;
assert.equal(tools, path.join(process.env.RUNNER_TEMP, 'vanta-live-browser/node_modules/playwright'));
const { chromium } = require(tools);
require('ts-node/register/transpile-only');
const { LiveKitService } = require('../src/services/livekit.service.ts');
const { RoomServiceClient } = require('livekit-server-sdk');
const service = new LiveKitService();
const admin = new RoomServiceClient(process.env.LIVEKIT_HOST, process.env.LIVEKIT_API_KEY, process.env.LIVEKIT_API_SECRET);
// Resolve the installed SDK's public CommonJS/UMD export from the actual
// frontend workspace. Do not assume a CDN-generated .min.js exists on disk.
const bundle = require.resolve('livekit-client', { paths: [path.resolve(__dirname, '../../frontend')] });
assert.match(path.basename(bundle), /^livekit-client\.umd(?:\.min)?\.js$/);
assert.ok(fs.existsSync(bundle), 'Locked LiveKit browser bundle missing');
const server = http.createServer((req, res) => {
  if (req.url === '/sdk.js') {
    res.writeHead(200, { 'Content-Type': 'application/javascript' });
    fs.createReadStream(bundle).pipe(res);
  } else {
    res.writeHead(200, { 'Content-Type': 'text/html', 'Content-Security-Policy': "default-src 'self'; connect-src 'self' " + signal + " " + testHost + "; media-src 'self' blob:; script-src 'self'; style-src 'self' 'unsafe-inline'" });
    res.end('<!doctype html><html><body><script src="/sdk.js"></script></body></html>');
  }
});
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, description, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await wait(250);
  }
  throw new Error('Timed out: ' + description);
}
async function makeClient(browser, origin, token) {
  const context = await browser.newContext({ permissions: ['camera', 'microphone'] });
  const page = await context.newPage();
  try {
    await page.goto(origin);
    await page.evaluate(async ({ token, signal }) => {
      const lk = window.LivekitClient;
      const room = new lk.Room({ adaptiveStream: false, dynacast: true });
      window.room = room;
      window.received = {};
      window.reconnects = 0;
      room.on(lk.RoomEvent.Reconnected, () => window.reconnects++);
      room.on(lk.RoomEvent.TrackSubscribed, (track, publication, participant) => {
        const id = participant.identity + ':' + track.kind;
        const el = track.attach();
        el.autoplay = true;
        el.muted = true;
        el.playsInline = true;
        document.body.appendChild(el);
        window.received[id] = { track, el, publication };
        void el.play().catch(() => {});
      });
      room.on(lk.RoomEvent.TrackUnsubscribed, (track, publication, participant) => {
        const id = participant.identity + ':' + track.kind;
        for (const el of track.detach()) el.remove();
        delete window.received[id];
      });
      await room.connect(signal, token, { autoSubscribe: true });
    }, { token, signal });
    return { context, page };
  } catch (err) {
    await context.close();
    throw err;
  }
}
async function publish(client) {
  await client.page.evaluate(async () => {
    await window.room.localParticipant.setCameraEnabled(true);
    await window.room.localParticipant.setMicrophoneEnabled(true);
  });
}
async function videoFrame(client, identity) {
  await client.page.waitForFunction(id => {
    const e = window.received[id + ':video']?.el;
    return e && e.videoWidth > 0 && e.readyState >= 2;
  }, identity, { timeout: 25000 });
  await client.page.evaluate(id => new Promise((resolve, reject) => {
    const video = window.received[id + ':video'].el;
    const timer = setTimeout(() => reject(new Error('No decoded video frame')), 10000);
    video.requestVideoFrameCallback(() => { clearTimeout(timer); resolve(); });
  }), identity);
}
async function media(client, identity) {
  await videoFrame(client, identity);
  await client.page.waitForFunction(id => {
    const track = window.received[id + ':audio']?.track;
    return track?.mediaStreamTrack?.readyState === 'live';
  }, identity, { timeout: 20000 });
  // Assert actual audio RTP reception, not just presence of a publication.
  await client.page.waitForFunction(async id => {
    const track = window.received[id + ':audio']?.track;
    if (!track || typeof track.getRTCStatsReport !== 'function') return false;
    const stats = await track.getRTCStatsReport();
    return !!stats && Array.from(stats.values()).some(s => s.type === 'inbound-rtp' && s.bytesReceived > 0);
  }, identity, { timeout: 20000 });
}
async function main() {
  const room = 'vanta-ci-cloud-' + randomUUID();
  let browser;
  let created = false;
  const results = [];
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = 'http://127.0.0.1:' + server.address().port;
    browser = await chromium.launch({ headless: true, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
    await service.createRoom(room); created = true;
    const host = await makeClient(browser, origin, await service.generateHostToken(room,'host','host'));
    const viewer = await makeClient(browser, origin, await service.generateViewerToken(room,'viewer','viewer'));
    await publish(host);
    await media(viewer, 'host');
    results.push('PASS Cloud host-to-viewer media');
    const before = await viewer.page.evaluate(() => window.reconnects);
    await viewer.page.evaluate(async () => { await window.room.simulateScenario('full-reconnect'); });
    await viewer.page.waitForFunction(n => window.reconnects > n && window.room.state === 'connected', before, { timeout: 30000 });
    await media(viewer,'host');
    results.push('PASS Cloud authorized full reconnect and media recovery');
    const guestToken = await service.generateGuestToken(room,'guest','guest');
    const guest = await makeClient(browser,origin,guestToken);
    await publish(guest); await media(viewer,'guest');
    // Issue another token immediately before removal, exercising the default
    // one-minute-buffer edge case. Test both independently after removal.
    const nearCutoff = await service.generateGuestToken(room,'guest','guest');
    await service.removeParticipant(room,'guest');
    await guest.page.waitForFunction(() => window.room.state === 'disconnected', undefined, { timeout: 20000 });
    await until(async () => !(await admin.listParticipants(room)).some(p=>p.identity==='guest'),'Cloud guest removed');
    await guest.context.close();
    async function deny(token, identity) {
      let replay;
      try { replay = await makeClient(browser,origin,token); } catch { /* control playback below distinguishes outage */ }
      if (replay) await replay.context.close();
      assert.equal(replay,undefined,'Cloud revoked token accepted');
      assert.ok(!(await admin.listParticipants(room)).some(p=>p.identity===identity),'Revoked participant reached media server');
    }
    await deny(guestToken,'guest');
    await deny(nearCutoff,'guest');
    results.push('PASS original and immediately pre-removal guest credentials rejected');
    // The explicit cutoff is strictly after the removal second; allow clocks
    // to cross it before requesting a new grant for a legitimate demotion.
    await wait(2100);
    const viewerToken = await service.generateViewerToken(room,'guest','guest');
    const demoted = await makeClient(browser,origin,viewerToken);
    await media(demoted,'host');
    const publishAllowed = await demoted.page.evaluate(async () => {
      const lk=window.LivekitClient;
      const track=await lk.createLocalVideoTrack();
      try { await window.room.localParticipant.publishTrack(track,{source:lk.Track.Source.Camera}); return true; }
      catch { return false; } finally { track.stop(); }
    });
    assert.equal(publishAllowed,false);
    results.push('PASS fresh viewer grant has no publishing rights');
    await service.removeParticipant(room,'guest');
    await demoted.page.waitForFunction(() => window.room.state === 'disconnected', undefined, {timeout:20000});
    await demoted.context.close();
    await deny(viewerToken,'guest');
    results.push('PASS removed viewer credential rejected');
    const departedToken=await service.generateViewerToken(room,'departed','departed');
    const departed=await makeClient(browser,origin,departedToken);
    await departed.page.evaluate(async()=>{await window.room.disconnect()});
    await departed.context.close();
    await until(async()=>!(await admin.listParticipants(room)).some(p=>p.identity==='departed'),'departed participant absent');
    await service.removeParticipant(room,'departed');
    await deny(departedToken,'departed');
    results.push('PASS token revocation after participant voluntarily departed');
    const control=await makeClient(browser,origin,await service.generateViewerToken(room,'control','control'));
    await media(control,'host');
    results.push('PASS authorized control playback after revocations');
  } finally {
    for(const result of results) console.log(result);
    if(browser) await browser.close();
    if(created) await admin.deleteRoom(room);
    await new Promise(resolve=>server.close(resolve));
  }
}
main().catch(error=>{console.error('Cloud acceptance failed:',String(error.message).replace(/eyJ[A-Za-z0-9_.-]+/g,'[redacted]'));process.exitCode=1;});
