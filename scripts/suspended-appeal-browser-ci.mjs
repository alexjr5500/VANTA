// Real Next.js production build, disposable browser, synthetic account and
// local-only mock API. No production account, credentials or provider traffic.
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
const origin = 'http://127.0.0.1:3000';
const user = { id: 'appeal-qa-user', username: 'appeal_qa', email: 'appeal@example.invalid', status: 'SUSPENDED', ageEligibility: 'adult', suspendedReason: 'Synthetic QA restriction', suspendedAt: '2026-12-01T12:00:00.000Z', suspendedUntil: '2026-12-30T12:00:00.000Z' };
let appeal = null, submissions = 0;
let ageReviewStatus = null, ageReviewAvailable = true;
const requests = [];
const api = createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Accept, X-Requested-With, X-Device-Fingerprint, X-Client-Version, X-Platform, X-Request-Id, Cache-Control, Pragma');
  if (req.method === 'OPTIONS' && req.headers['access-control-request-headers']) res.setHeader('Access-Control-Allow-Headers', req.headers['access-control-request-headers']);
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
  const path = new URL(req.url, 'http://127.0.0.1:5000').pathname;
  requests.push(req.method + ' ' + path);
  const send = (status, data) => { res.writeHead(status); res.end(JSON.stringify(data)); };
  if (path === '/api/auth/me') return send(200, { user });
  if (path === '/api/auth/age-review') return ageReviewAvailable ? send(200, { enabled: true, review: ageReviewStatus }) : send(503, { error: 'Synthetic review outage' });
  if (path === '/api/appeals/account') return send(200, { account: user, appeal });
  if (path === '/api/appeals' && req.method === 'POST') {
    let raw = ''; for await (const chunk of req) { raw += chunk; if (raw.length > 12000) return send(413, {}); }
    const input = JSON.parse(raw);
    if (input.explanation?.trim().length < 20) return send(400, { error: 'Invalid explanation' });
    submissions++;
    appeal = { id: 'qa-appeal', userId: user.id, category: input.category, explanation: input.explanation, accountStatus: 'SUSPENDED', status: 'PENDING', createdAt: new Date().toISOString() };
    return send(201, { appeal });
  }
  if (path === '/api/settings/privacy') return send(200, { accent: 'gold', density: 'comfortable', language: 'en' });
  if (path.includes('unread')) return send(200, { count: 0, unreadCount: 0 });
  return send(404, { error: 'Not part of synthetic fixture' });
});
const profile = await mkdtemp(join(tmpdir(), 'vanta-appeal-'));
let app, browser, ws;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(check, label, timeout = 45000) {
  const start = Date.now();
  while (Date.now() - start < timeout) { try { const value = await check(); if (value) return value; } catch {} await sleep(250); }
  throw new Error('Timed out: ' + label);
}
try {
  await new Promise((resolve, reject) => { api.once('error', reject); api.listen(5000, '127.0.0.1', resolve); });
  app = spawn('npm', ['--prefix', 'frontend', 'run', 'start', '--', '--hostname', '127.0.0.1', '--port', '3000'], { stdio: 'ignore', detached: true });
  await until(async () => (await fetch(origin + '/account/suspended')).ok, 'Next.js startup');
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
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: 'if(location.origin === ' + JSON.stringify(origin) + '){localStorage.setItem("vanta_token","synthetic-qa-session");localStorage.setItem("vanta_user",' + JSON.stringify(JSON.stringify(user)) + ');localStorage.setItem("vanta_accent","gold");}' });
  await cdp('Emulation.setDeviceMetricsOverride', { width: 393, height: 852, deviceScaleFactor: 1, mobile: true });
  await cdp('Page.navigate', { url: origin + '/home' });
  await until(() => evaluate('Boolean(document.querySelector("[data-vanta-suspension-notice]"))'), 'inline suspension notice');
  // Simulate the Android edge-to-edge status-bar inset without modifying native chrome.
  await evaluate('document.documentElement.classList.add("vanta-native-global-edge");document.documentElement.style.setProperty("--vanta-edge-safe-top","28px")');
  // The story tray animates its padding over 300ms; measure after the actual
  // simulated native inset has propagated and the transition has settled.
  await until(() => evaluate('parseFloat(getComputedStyle(document.querySelector(".vanta-story-tray")).paddingTop) >= 31'), 'story tray native inset applied');
  await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
  const homeReport = await evaluate(`(() => {
    const notice = document.querySelector('[data-vanta-suspension-notice]');
    const filters = document.querySelector('nav[aria-label="Feed filters"]');
    const story = document.querySelector('.vanta-story-tray');
    return { noticeTop: notice.getBoundingClientRect().top, filtersBottom: filters.getBoundingClientRect().bottom, storyTop: story.getBoundingClientRect().top, storyContentTop: story.firstElementChild.getBoundingClientRect().top, count: document.querySelectorAll('[data-vanta-suspension-notice]').length, inFeed: Boolean(notice.closest('[data-vanta-page="home"]')) };
  })()`);
  console.log('SUSPENDED_HOME_GEOMETRY ' + JSON.stringify(homeReport));
  assert.equal(homeReport.count, 1);
  assert.ok(homeReport.inFeed && homeReport.noticeTop >= homeReport.filtersBottom - 1, 'notice must sit below feed filters');
  assert.ok(homeReport.storyContentTop >= 28 && homeReport.noticeTop >= 28, 'status bar inset');
  await mkdir('qa-appeal-screenshots', { recursive: true });
  const homeScreenshot = await cdp('Page.captureScreenshot', { format: 'png' });
  await writeFile('qa-appeal-screenshots/suspended-home-mobile.png', Buffer.from(homeScreenshot.data, 'base64'));
  await evaluate('document.querySelector("button[aria-label=Create]").click()');
  await until(() => evaluate('Boolean(document.querySelector("dialog[open][aria-labelledby=suspension-action-title]"))'), 'suspended action dialog');
  assert.equal(await evaluate('document.getElementById("suspension-action-title").textContent'), 'Suspended');
  const dialogScreenshot = await cdp('Page.captureScreenshot', { format: 'png' });
  await writeFile('qa-appeal-screenshots/suspended-dialog-mobile.png', Buffer.from(dialogScreenshot.data, 'base64'));
  await evaluate('Array.from(document.querySelectorAll("dialog[open] button")).find(b=>b.textContent==="Dismiss").click()');
  await until(() => evaluate('!document.querySelector("dialog[open][aria-labelledby=suspension-action-title]")'), 'dismiss action restriction');
  console.log('SUSPENDED_HOME_BROWSER_QA ' + JSON.stringify(homeReport));
  await cdp('Page.navigate', { url: origin + '/account/suspended' });
  try {
    await until(() => evaluate('Boolean(document.querySelector("#appeal-explanation"))'), 'rendered appeal form');
  } catch (error) {
    await mkdir('qa-appeal-screenshots', { recursive: true });
    const failed = await cdp('Page.captureScreenshot', { format: 'png' });
    await writeFile('qa-appeal-screenshots/failed-render.png', Buffer.from(failed.data, 'base64'));
    console.log('SYNTHETIC_APPEAL_DIAGNOSTICS ' + JSON.stringify({ requests: requests.slice(-50), page: await evaluate('({path:location.pathname, text:document.body.innerText.slice(0,1200), tokenPresent:Boolean(localStorage.getItem("vanta_token"))})') }));
    throw error;
  }
  await evaluate('document.fonts.ready.then(()=>true)');
  const inspect = `(() => {
    const controls = ['appeal-category','appeal-explanation','appeal-support'].map(id => {
      const el = document.getElementById(id), rect = el?.getBoundingClientRect();
      return { id, label: el?.labels?.[0]?.textContent?.trim(), width: rect?.width, left: rect?.left, right: rect?.right };
    });
    const submit = document.querySelector('form button[type=submit]');
    return { width: innerWidth, scrollWidth: document.documentElement.scrollWidth, controls, submitHeight: submit?.getBoundingClientRect().height, title: document.querySelector('#account-notice-title')?.textContent, background: getComputedStyle(document.querySelector('main')).backgroundColor };
  })()`;
  const report = await evaluate(inspect);
  assert.equal(report.title, 'Account Suspended');
  assert.ok(report.scrollWidth <= report.width + 1, 'horizontal overflow');
  assert.ok(report.controls.every(c => c.label && c.width > 100 && c.left >= 0 && c.right <= report.width + 1), 'form controls clipped or unlabeled');
  assert.ok(report.submitHeight >= 44, 'submit touch target');
  await mkdir('qa-appeal-screenshots', { recursive: true });
  async function screenshot(name) {
    const result = await cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    await writeFile('qa-appeal-screenshots/' + name + '.png', Buffer.from(result.data, 'base64'));
  }
  await screenshot('mobile-top');
  await evaluate('document.querySelector("form button[type=submit]").scrollIntoView({block:"center"})');
  await screenshot('mobile-form');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await evaluate('scrollTo(0,0)');
  await screenshot('desktop');
  // Real DOM input, native validation and pending-state transition.
  await evaluate('document.getElementById("appeal-explanation").focus()');
  await cdp('Input.insertText', { text: 'Synthetic QA explanation for the moderator to review.' });
  await evaluate('document.querySelector("form button[type=submit]").click()');
  await until(() => evaluate('document.body.innerText.includes("Pending review") && !document.querySelector("#appeal-explanation")'), 'appeal pending state');
  assert.equal(submissions, 1, 'single appeal submission');
  await screenshot('pending-review');
  user.status = 'ACTIVE';
  await evaluate('window.dispatchEvent(new Event("focus"))');
  await until(() => evaluate('location.pathname === "/reels"'), 'restored session navigation');
  console.log('SUSPENDED_APPEAL_BROWSER_QA ' + JSON.stringify({ ...report, singleSubmission: true, pendingState: true, restoredNavigation: true }));
  // The same disposable account now exercises age-specific recovery. The
  // injected cached profile is intentionally stale; /me controls eligibility.
  user.ageEligibility = 'underage';
  ageReviewStatus = { status: 'PENDING', expiresAt: new Date(Date.now() + 86400000).toISOString() };
  await cdp('Emulation.setDeviceMetricsOverride', { width: 393, height: 852, deviceScaleFactor: 1, mobile: true });
  await cdp('Page.navigate', { url: origin + '/discover' });
  await until(() => evaluate('location.pathname === "/account/age-eligibility" && document.body.innerText.includes("Access is restricted")'), 'underage recovery redirect');
  assert.equal(await evaluate('Boolean(document.querySelector("nav[aria-label=\\"Mobile navigation\\"]"))'), false, 'no product tabs on age recovery');
  await evaluate('Array.from(document.querySelectorAll("button")).find(b=>b.textContent==="Request age review").click()');
  await until(() => evaluate('document.body.innerText.includes("Pending review")'), 'age review pending');
  assert.equal(await evaluate('location.pathname'), '/account/age-eligibility');
  await screenshot('age-review-pending');
  await cdp('Page.navigate', { url: origin + '/home' });
  await until(() => evaluate('location.pathname === "/account/age-eligibility"'), 'direct route remains restricted');
  // Approval / natural adulthood must recover from /me even if the review
  // endpoint is unavailable. No client-side DOB or status is changed.
  ageReviewAvailable = false;
  user.ageEligibility = 'adult';
  await evaluate('window.dispatchEvent(new Event("focus"))');
  await until(() => evaluate('location.pathname === "/reels"'), 'adult recovery independent of review service');
  console.log('AGE_REVIEW_NAVIGATION_QA ' + JSON.stringify({ restrictedRedirect: true, noProductTabs: true, pendingRestricted: true, adultRecovery: true }));
} finally {
  ws?.close();
  if (browser && browser.exitCode === null) browser.kill('SIGTERM');
  if (app && app.exitCode === null) { try { process.kill(-app.pid, 'SIGTERM'); } catch {} }
  api.closeAllConnections?.();
  await new Promise(resolve => api.close(resolve));
  await rm(profile, { recursive: true, force: true }).catch(() => {});
}
