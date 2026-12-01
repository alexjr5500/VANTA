// Real browser + real disposable LiveKit. Deliberately cannot target production.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { randomUUID } = require('node:crypto');

assert.equal(process.env.GITHUB_ACTIONS, 'true');
assert.equal(process.env.VANTA_LIVEKIT_ISOLATED_CI, '1');
assert.equal(process.env.LIVEKIT_HOST, 'http://127.0.0.1:7880');
assert.equal(process.env.DATABASE_URL, 'postgresql://test:test@127.0.0.1:5432/vanta_live_test');
assert.match(process.env.LIVEKIT_API_KEY || '', /^ci_[a-f0-9]{24}$/);
assert.match(process.env.LIVEKIT_API_SECRET || '', /^[a-f0-9]{64}$/);
const tools = process.env.VANTA_LIVE_BROWSER_PATH;
assert.equal(tools, path.join(process.env.RUNNER_TEMP, 'vanta-live-browser/node_modules/playwright'));
const { chromium } = require(tools);
require('ts-node/register/transpile-only');
const { LiveKitService } = require('../src/services/livekit.service.ts');
const { createLiveMediaGateway } = require('../src/services/live-media-gateway.ts');
const { authorizeMediaAdmission } = require('../src/security/live-media-admission.ts');
const { prisma } = require('../src/prisma.ts');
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
    res.writeHead(200, { 'Content-Type': 'text/html', 'Content-Security-Policy': "default-src 'self'; connect-src 'self' ws://127.0.0.1:7444 http://127.0.0.1:7444; media-src 'self' blob:; script-src 'self'; style-src 'self' 'unsafe-inline'" });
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
    await page.evaluate(async token => {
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
      await room.connect('ws://127.0.0.1:7444', token, { autoSubscribe: true, rtcConfig: { iceServers: [] } });
    }, token);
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
  const room = 'ci-live-' + randomUUID();
  let browser;
  const gateway = createLiveMediaGateway({ key: process.env.LIVEKIT_API_KEY, secret: process.env.LIVEKIT_API_SECRET,
    upstream: process.env.LIVEKIT_HOST, authorize: request => authorizeMediaAdmission(prisma, request) });
  const results = [];
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = 'http://127.0.0.1:' + server.address().port;
    browser = await chromium.launch({ headless: true, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
    await new Promise(resolve => gateway.listen(7444, '127.0.0.1', resolve));
    await prisma.$executeRawUnsafe('CREATE TABLE "LiveStream" (id text PRIMARY KEY, "liveKitRoom" text UNIQUE, "hostId" text NOT NULL, active boolean NOT NULL, status text NOT NULL, "moderationRemovedAt" timestamp, "bannedUsers" text, "approvedGuests" text, "allowGuests" boolean NOT NULL)');
    await prisma.$executeRawUnsafe('CREATE TABLE "UserSettings" (id text PRIMARY KEY, "userId" text UNIQUE, "liveStreamVisibility" text, "privacyLiveStream" text)');
    await prisma.$executeRawUnsafe('CREATE TABLE "Follow" (id text PRIMARY KEY, "followerId" text NOT NULL, "followingId" text NOT NULL, UNIQUE("followerId","followingId"))');
    await prisma.$executeRawUnsafe('INSERT INTO "LiveStream" (id,"liveKitRoom","hostId",active,status,"approvedGuests","allowGuests") VALUES ($1,$2,$3,true,$4,$5,true)', room, room, 'host', 'LIVE', '["guest"]');
    await service.createRoom(room);
    const hostToken = await service.generateHostToken(room, 'host', 'host');
    const viewerToken = await service.generateViewerToken(room, 'viewer', 'viewer');
    const guestToken = await service.generateGuestToken(room, 'guest', 'guest');
    const host = await makeClient(browser, origin, hostToken);
    const viewer = await makeClient(browser, origin, viewerToken);
    await publish(host);
    await media(viewer, 'host');
    results.push('PASS host camera/mic decoded by independent viewer');
    const denied = await viewer.page.evaluate(async () => {
      const lk = window.LivekitClient;
      const track = await lk.createLocalVideoTrack();
      try {
        await window.room.localParticipant.publishTrack(track, { source: lk.Track.Source.Camera });
        return false;
      } catch { return true; }
      finally { track.stop(); }
    });
    assert.equal(denied, true, 'Viewer must not publish camera');
    results.push('PASS viewer track publication denied');
    const guest = await makeClient(browser, origin, guestToken);
    await publish(guest);
    await media(viewer, 'guest');
    const screenDenied = await guest.page.evaluate(async () => {
      const lk = window.LivekitClient;
      const canvas = document.createElement('canvas');
      canvas.width = 320; canvas.height = 240;
      canvas.getContext('2d').fillRect(0, 0, 320, 240);
      const track = canvas.captureStream(10).getVideoTracks()[0];
      try {
        await window.room.localParticipant.publishTrack(track, { source: lk.Track.Source.ScreenShare });
        return false;
      } catch { return true; }
      finally { track.stop(); }
    });
    assert.equal(screenDenied, true, 'Guest must not publish screen share');
    results.push('PASS guest camera/mic received, screen-share publication denied');
    const before = await viewer.page.evaluate(() => window.reconnects);
    await viewer.page.evaluate(async () => {
      if (typeof window.room.simulateScenario !== 'function') throw new Error('SDK reconnect simulation unavailable');
      await window.room.simulateScenario('full-reconnect');
    });
    await viewer.page.waitForFunction(n => window.reconnects > n && window.room.state === 'connected', before, { timeout: 30000 });
    await media(viewer, 'host');
    results.push('PASS full client reconnect and resumed host media');
    // Prove removal, not merely successful return from the application's wrapper.
    await prisma.$executeRawUnsafe('UPDATE "LiveStream" SET "approvedGuests"=$1 WHERE id=$2', '[]', room);
    await service.removeParticipant(room, 'guest');
    await guest.page.waitForFunction(() => window.room.state === 'disconnected', undefined, { timeout: 15000 });
    await until(async () => !(await admin.listParticipants(room)).some(p => p.identity === 'guest'), 'removed guest absent');
    await guest.context.close();
    results.push('PASS guest removal confirmed by browser and media server');
    // Strict release gate: old token must not let a banned/demoted participant
    // regain publish access. Never treat an accepted replay as a passing test.
    let replayAccepted = false;
    let replay;
    try {
      replay = await makeClient(browser, origin, guestToken);
      replayAccepted = true;
    } catch { /* a separate valid control below ensures the service stayed up */ }
    if (replay) await replay.context.close();
    const control = await makeClient(browser, origin, await service.generateViewerToken(room, 'control', 'control'));
    await media(control, 'host');
    results.push('PASS authorized control viewer still receives host media after removal');
    results.push(replayAccepted ? 'FAIL previously issued guest token was accepted after removal' : 'PASS previously issued guest token rejected after removal');
    assert.equal(replayAccepted, false, 'Strict token-replay gate failed; do not merge until deployment-specific revocation is verified');
    assert.ok(!(await admin.listParticipants(room)).some(p => p.identity === 'guest'), 'Rejected guest must not reach media server');
    // A revoked guest may legitimately return as a viewer using a fresh,
    // subscribe-only token, but a banned viewer may not replay even that grant.
    const guestViewerToken = await service.generateViewerToken(room, 'guest', 'guest');
    const demoted = await makeClient(browser, origin, guestViewerToken);
    await media(demoted, 'host');
    results.push('PASS demoted guest can return only with a viewer grant');
    await prisma.$executeRawUnsafe('UPDATE "LiveStream" SET "bannedUsers"=$1 WHERE id=$2', '["guest"]', room);
    await service.removeParticipant(room, 'guest');
    await demoted.context.close();
    let bannedReplay;
    try { bannedReplay = await makeClient(browser, origin, guestViewerToken); } catch { /* expected denial */ }
    if (bannedReplay) await bannedReplay.context.close();
    assert.equal(bannedReplay, undefined, 'Banned viewer token replay must be denied');
    assert.ok(!(await admin.listParticipants(room)).some(p => p.identity === 'guest'));
    await media(control, 'host');
    results.push('PASS banned viewer token replay denied, authorized media continues');
  } finally {
    for (const result of results) console.log(result);
    if (browser) await browser.close();
    await service.closeRoom(room);
    await prisma.$disconnect();
    gateway.closeAllConnections();
    await new Promise(resolve => gateway.close(resolve));
    await new Promise(resolve => server.close(resolve));
  }
}
main().catch(error => { console.error('LiveKit acceptance failed:', String(error.message).replace(/eyJ[A-Za-z0-9_.-]+/g, '[redacted]')); process.exitCode = 1; });
