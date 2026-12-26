// Actual Next.js production UI with a disposable Chromium profile and local
// synthetic API. Never use production accounts, credentials or external traffic.
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
const origin = 'http://127.0.0.1:3000';
const user = { id:'celebration-qa-admin', username:'celebration_qa', email:'celebrations@example.invalid', status:'ACTIVE', ageEligibility:'adult', role:'ADMIN' };
let config = { revision:0, enabled:false, celebrations:[] };
let writes = 0, activeReads = 0, christmasReads = 0, conflict = false, crowdedStories = false;
const christmasGreeting = 'May your Christmas be full of good company.';
const originalDate = new Date(Date.now() - 44 * 86_400_000).toISOString();
const previousYear = new Date(new Date().getFullYear() - 1, 11, 18, 12).toISOString();
const feedAuthor = { id:'seasonal-fixture-author', username:'seasonal_tester', fullName:'Seasonal Tester' };
const samplePosts = [
  { id:'seasonal-date-post', type:'post', content:'Older publication fixture', createdAt:originalDate, author:feedAuthor },
  { id:'seasonal-video-post', type:'post', content:'Real video poster fixture', createdAt:previousYear, author:feedAuthor,
    media:'/uploads/fixture-video.mp4', attachments:[{ id:'fixture-video', url:'/uploads/fixture-video.mp4', type:'VIDEO', thumbnailUrl:'/uploads/fixture-poster.webp' }] },
];
const requests = [];
// Publishing a post uses POST /api/feed exactly. Feed view tracking uses
// POST /api/feed/:id/views and may run during the longer snowfall checks.
const noPostPublished = () => !requests.includes('POST /api/feed');
const api = createServer(async (req,res) => {
  res.setHeader('Access-Control-Allow-Origin',origin);
  res.setHeader('Access-Control-Allow-Methods','GET, PUT, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers',req.headers['access-control-request-headers'] || 'Authorization, Content-Type');
  res.setHeader('Access-Control-Allow-Credentials','true');
  res.setHeader('Content-Type','application/json'); res.setHeader('Cache-Control','no-store');
  if(req.method === 'OPTIONS') { res.writeHead(204);res.end();return; }
  const path = new URL(req.url,'http://127.0.0.1:5000').pathname;
  requests.push(req.method+' '+path);
  const send = (status,data) => { res.writeHead(status);res.end(JSON.stringify(data)); };
  if(path === '/uploads/fixture-poster.webp') {
    res.setHeader('Content-Type','image/webp');
    res.writeHead(200); res.end(await readFile('frontend/public/celebrations/christmas-banner.webp')); return;
  }
  if(path === '/uploads/fixture-video.mp4') return send(404,{error:'Video intentionally unavailable: preserve real poster'});
  if(path === '/api/feed/home') return send(200,{items:samplePosts,hasMore:false});
  if(path === '/api/stories' && crowdedStories) return send(200,Array.from({length:8},(_,i)=>({
    user:{id:'story-user-'+i,username:'story_friend_'+i},
    stories:[{id:'story-'+i,userId:'story-user-'+i,mediaType:'TEXT',mediaUrl:'',viewed:i%2===0}],
    hasUnviewed:i%2!==0,
  })));
  if(path === '/api/auth/me') return send(200,{user});
  if(path === '/api/settings/privacy') return send(200,{accent:'gold',density:'comfortable',language:'en'});
  if(path === '/api/admin/celebrations') {
    if(req.method === 'GET') return send(200,config);
    if(req.method === 'PUT') {
      let raw=''; for await(const chunk of req){raw+=chunk;if(raw.length>100000)return send(413,{error:'Too large'});}
      const body=JSON.parse(raw);
      if(conflict || body.revision !== config.revision) { conflict=false; return send(409,{error:'Celebrations changed. Reload the current configuration before editing again.'}); }
      config={...body,revision:body.revision+1};writes++;
      return send(200,config);
    }
  }
  if(path === '/api/settings/celebrations/active') {
    activeReads++;
    const now = new Date();
    return send(200,{serverNow:now.toISOString(),celebrations:config.enabled?config.celebrations.filter(e=>e.enabled&&Date.parse(e.startsAt)<=now&&Date.parse(e.endsAt)>now).map(({id,kind,title,greeting,endsAt})=>({id,kind,title,greeting,endsAt,...(kind==='christmas'?{postGreeting:christmasGreeting}:{})})):[]});
  }
  if (/^\/api\/settings\/celebrations\/[^/]+\/christmas$/.test(path)) {
    christmasReads++;
    return send(200, {
      posts:[{id:'seasonal-date-post',content:'Christmas with friends #Christmas',author:feedAuthor,photoUrl:'/uploads/fixture-poster.webp'}],
      reels:[{id:'holiday-reel',title:'Christmas lights',thumbnailUrl:'/uploads/fixture-poster.webp',creator:feedAuthor}],
    });
  }
  if(path.includes('unread'))return send(200,{count:0,unreadCount:0});
  if(/^\/api\/(feed|profiles|reels|live|communities|stories|notifications)/.test(path))return send(200,{data:[],count:0});
  return send(404,{error:'Not part of synthetic fixture'});
});
const profile = await mkdtemp(join(tmpdir(), 'vanta-celebrations-'));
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
  await until(async () => (await fetch(origin + '/admin/celebrations')).ok, 'Next.js startup');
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

  // Observe the real Web Animations calls of the production UI, without
  // changing the animation engine or intercepting any user action.
  async function captureInteractionMotion() {
    await evaluate(`(() => {
      window.__vantaQaMotion = [];
      if (window.__vantaQaMotionInstalled) return true;
      window.__vantaQaMotionInstalled = true;
      const animate = Element.prototype.animate;
      Element.prototype.animate = function(frames, options) {
        if (Array.isArray(frames) && frames.some(frame => frame.scale)) {
          window.__vantaQaMotion.push({
            thumb: this.hasAttribute('data-vanta-toggle-thumb'),
            menu: this.hasAttribute('data-vanta-origin-menu'),
            id: this.id,
            label: this.getAttribute('aria-label'),
            frames: frames.map(frame => ({scale: frame.scale, origin: frame.transformOrigin})),
            duration: typeof options === 'number' ? options : options?.duration
          });
        }
        return animate.call(this, frames, options);
      };
      return true;
    })()`);
  }
  const motionRecords = () => evaluate('window.__vantaQaMotion || []');
  async function openMotionMenu(trigger, panel, label, reduced = false) {
    await captureInteractionMotion();
    await evaluate(`(() => { const b = document.querySelector(${JSON.stringify(trigger)}); if (!b) throw Error('Missing menu trigger'); b.focus(); b.click(); return true; })()`);
    await until(() => evaluate(`(() => {const el=document.querySelector(${JSON.stringify(panel)});return !!el && !el.hidden && el.getClientRects().length>0})()`), label + ' opens');
    if (reduced) {
      await sleep(650);
      assert.equal((await motionRecords()).filter(row => row.menu).length, 0, label + ' respects reduced motion');
    } else {
      await until(async () => (await motionRecords()).some(row => row.menu && row.frames.some(frame => frame.origin)), label + ' uses origin-aware motion');
      const entry = (await motionRecords()).find(row => row.menu && row.frames.some(frame => frame.origin));
      assert.match(entry.frames[0].origin, /^\d+(?:\.\d+)?% \d+(?:\.\d+)?%$/);
      assert.equal(entry.duration,190);
      assert.equal(entry.frames.at(-1).scale,'1 1');
    }
  }
  await cdp('Page.enable');
  await cdp('Page.addScriptToEvaluateOnNewDocument',{source:'if(location.origin === '+JSON.stringify(origin)+'){localStorage.setItem("vanta_token","synthetic-celebration-session");localStorage.setItem("vanta_user",'+JSON.stringify(JSON.stringify(user))+');localStorage.setItem("vanta_accent","gold");}'});
  await cdp('Emulation.setDeviceMetricsOverride',{width:393,height:852,deviceScaleFactor:1,mobile:true});
  async function navigate(path){await cdp('Page.navigate',{url:origin+path});}
  async function click(text) {
    await evaluate(`(() => {const b=Array.from(document.querySelectorAll('[data-vanta-celebration-admin] button')).find(b=>b.textContent.trim()===${JSON.stringify(text)});if(!b||b.disabled)throw Error('button unavailable');b.click();return true;})()`);
  }
  const editor = '[data-celebration-editor]';
  async function input(selector,value) {
    await evaluate(`(() => {const el=document.querySelector(${JSON.stringify(selector)});if(!el)throw Error('input missing');Object.getOwnPropertyDescriptor(el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));return true;})()`);
  }
  async function screenshot(name){
    await mkdir('qa-celebrations-screenshots',{recursive:true});
    const result=await cdp('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
    await writeFile('qa-celebrations-screenshots/'+name+'.png',Buffer.from(result.data,'base64'));
  }
  async function save(expected) {
    await click('Save celebration configuration');
    await until(()=>writes===expected,'saved configuration');
    await until(()=>evaluate('document.body.innerText.includes("Celebration configuration saved.")'),'save confirmation');
  }
  await navigate('/admin/celebrations');
  try {
    await until(()=>evaluate('Boolean(document.querySelector("[data-vanta-celebration-admin] form"))'),'admin editor, authenticated synthetic user');
    await click('Add celebration');
    await until(()=>evaluate('Boolean(document.querySelector("[data-celebration-editor]"))'),'template created');
    const start=new Date(Date.now()-3600000).toISOString().slice(0,16),end=new Date(Date.now()+3600000).toISOString().slice(0,16);
    await input(editor+' input[maxlength="80"]','Synthetic Christmas');
    await input(editor+' input[type="datetime-local"]:nth-of-type(1)',start);
    // Two date inputs are in separate labels. Address by document order.
    await evaluate(`(() => {const el=document.querySelectorAll('[data-celebration-editor] input[type=datetime-local]')[1];Object.getOwnPropertyDescriptor(el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(end)});el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));return true;})()`);
    await input(editor+' input[placeholder="NG, United States, China"]','NG');
    await evaluate('document.querySelector("[data-vanta-celebration-admin] input[type=checkbox]").click();document.querySelector("[data-celebration-editor] input[type=checkbox]").click()');
    await until(()=>evaluate('Boolean(document.querySelector("[data-celebration-editor] [data-festive-logo=christmas] img"))'),'real decorated brand preview');
    const layout = await evaluate(`(() => {const root=document.querySelector('[data-vanta-celebration-admin]');const bounds=root.getBoundingClientRect();return {viewport:innerWidth,left:bounds.left,right:bounds.right,width:root.scrollWidth,client:root.clientWidth,form:root.querySelector('form').getBoundingClientRect().right};})()`);
    assert.ok(layout.right<=layout.viewport+1 && layout.width<=layout.client+2 && layout.form<=layout.viewport+1,'admin mobile layout must not clip');
    await screenshot('admin-mobile');
    await save(1);
    assert.equal(config.celebrations[0].title,'Synthetic Christmas');
    assert.equal(config.celebrations[0].startsAt,start+':00.000Z');
    assert.equal(config.celebrations[0].endsAt,end+':00.000Z');
    assert.deepEqual(config.celebrations[0].countries,['NG']);
    assert.equal(config.enabled,true);
    // Fresh, authenticated devices start enabled, without a manual opt-in.
    const toggle='[role=switch][aria-label="Show seasonal celebrations"]';
    const preferenceKey='vanta_celebrations_v1:celebration-qa-admin';
    await navigate('/settings/appearance');
    await until(()=>evaluate('Boolean(document.querySelector('+JSON.stringify(toggle)+')&&!document.querySelector('+JSON.stringify(toggle)+').disabled)'),'celebration preference');
    assert.equal(await evaluate('document.querySelector('+JSON.stringify(toggle)+').getAttribute("aria-checked")'),'true','default switch is enabled');
    assert.equal(await evaluate('localStorage.getItem('+JSON.stringify(preferenceKey)+')'),null,'no explicit preference on fresh device');
    assert.equal(activeReads,0,'no active-event polling on the settings or admin screens');
    await navigate('/discover');
    await until(()=>evaluate('Boolean(document.querySelector("[data-vanta-page=discover] header [data-festive-logo=christmas]")) && document.body.innerText.includes("Synthetic Christmas")'),'default-on shows decorated logo and greeting');
    assert.ok(activeReads>0,'default-on loads eligible events');
    const art = await evaluate(`(() => {const node=document.querySelector('.vanta-celebration-art');const before=getComputedStyle(node).color;const accents=['gold','violet','sapphire','emerald','ruby','rose','platinum'];const values=accents.map(accent=>{document.documentElement.dataset.accent=accent;return {accent:document.documentElement.dataset.accent,color:getComputedStyle(node).color};});document.documentElement.dataset.accent='gold';return {before,values};})()`);
    assert.ok(art.values.every(row=>row.color===art.before),'art palette must be independent of all accents');
    const banner = '[data-celebration-banner="christmas"]';
    await until(()=>evaluate('getComputedStyle(document.querySelector('+JSON.stringify(banner)+')).backgroundImage.includes("christmas-banner.webp")'),'Christmas artwork applied');
    assert.equal(await evaluate('document.querySelector('+JSON.stringify(banner)+').scrollWidth <= document.querySelector('+JSON.stringify(banner)+').clientWidth'),true,'banner must not horizontally overflow');
    assert.equal(await evaluate('document.body.innerText.includes("Post greeting") && document.body.innerText.includes("Explore Christmas posts")'),true);
    await screenshot('discover-christmas');
    await cdp('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
    await until(()=>evaluate('getComputedStyle(document.querySelector(".vanta-celebration-art-core")).animationName==="none"'),'system reduced motion');
    await navigate('/home');
    const christmasHome = '[data-vanta-page="home"][data-vanta-home-christmas="on"]';
    const snowLayer = '[data-vanta-home-snow]';
    await until(()=>evaluate('Boolean(document.querySelector('+JSON.stringify(christmasHome)+'))'),'Christmas Home is eligible');
    // The actual Home filter still opens and closes with reduced motion.
    await until(()=>evaluate(`Boolean(document.querySelector('[aria-label="Feed options"]'))`),'Home filter ready');
    await openMotionMenu('[aria-label="Feed options"]','#home-feed-options','Reduced-motion feed options',true);
    await evaluate('document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}))');
    await until(()=>evaluate('document.querySelector("#home-feed-options").hidden'),'Escape closes reduced-motion menu');
    await until(()=>evaluate('Boolean(document.querySelector("[data-story-card=own] [data-vanta-story-circle]"))'),'normal own-story circle');
    await until(()=>evaluate('Array.from(document.querySelectorAll("time[datetime]")).some(t=>t.dateTime==='+JSON.stringify(originalDate)+')'),'fixed publication date rendered');
    const homePlacement = await evaluate(`(() => {
      const home = document.querySelector('[data-vanta-page="home"]');
      const stories = home.querySelector('[aria-label="Stories and Status"]');
      const filters = home.querySelector('nav[aria-label="Feed filters"]');
      const post = Array.from(home.querySelectorAll('time[datetime]')).find(item => item.dateTime === ${JSON.stringify(originalDate)});
      const storyCircle = stories.querySelector('[data-story-card=own] [data-vanta-story-circle]');
      const author = home.querySelector('[data-vanta-avatar][aria-label="seasonal_tester"]');
      const before = (a,b) => !!(a && b && (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING));
      const hasHat = el => {
        if (!el) return false;
        const hat = getComputedStyle(el,'::before');
        const rect = el.getBoundingClientRect();
        const minBottom = el.matches('[data-vanta-story-circle]') || el.closest('[data-vanta-home-feed-card]:first-child') ? .70 : .78;
        return hat.backgroundImage.includes('data:image/webp') && hat.pointerEvents === 'none'
          && parseFloat(hat.width)/rect.width >= 1.05
          && parseFloat(hat.bottom)/rect.height >= minBottom
          && parseFloat(hat.height) > rect.height - parseFloat(hat.bottom);
      };
      return {
        noBanner: !home.querySelector('[data-vanta-seasonal-home], [data-celebration-banner]'),
        storiesBeforeFilters: before(stories, filters),
        filtersBeforePost: before(filters, post),
        normalStoryRing: !stories.querySelector('[data-festive-avatar-frame]'),
        storyHat: hasHat(storyCircle),
        postAuthorHat: hasHat(author),
        noDuplicateHat: getComputedStyle(storyCircle.querySelector('[data-vanta-avatar]'),'::before').display === 'none',
        noReducedMotionSnow: !home.querySelector('[data-vanta-home-snow]'),
        noHorizontalOverflow: home.scrollWidth <= home.clientWidth + 1
      };
    })()`);
    assert.ok(Object.values(homePlacement).every(Boolean), 'Home hats without a banner or displaced feed: ' + JSON.stringify(homePlacement));
    // Compare the same real DOM with and without the decorative CSS. The
    // horizontal scroller's paint area may extend upwards, but its children,
    // controls, original ring, and feed geometry must not move.
    const statusGeometry = `(() => {
      const home=document.querySelector('[data-vanta-page="home"]');
      const stories=home.querySelector('[aria-label="Stories and Status"]');
      const circle=stories.querySelector('[data-story-card=own] [data-vanta-story-circle]');
      const box=el=>{const {x,y,width,height}=el.getBoundingClientRect();return [x,y,width,height].map(v=>Math.round(v*100)/100);};
      const geo=()=>({
        tray:box(stories),
        circles:Array.from(stories.querySelectorAll('[data-vanta-story-circle]'),box),
        ownCard:box(stories.querySelector('[data-story-card=own]')),
        addButton:box(stories.querySelector('[aria-label="Add a Status or Story"]')),
        label:box(stories.querySelector('[data-story-card=own] > span:last-child')),
        filters:box(home.querySelector('nav[aria-label="Feed filters"]')),
        authors:Array.from(home.querySelectorAll('[data-vanta-home-feed-card] [data-vanta-avatar]'),box),
        ring:getComputedStyle(circle.firstElementChild).background,
        beforeBackground:getComputedStyle(circle.firstElementChild).border,
      });
      const on=geo();
      home.removeAttribute('data-vanta-home-christmas');
      const off=geo();
      home.setAttribute('data-vanta-home-christmas','on');
      const hat=getComputedStyle(circle,'::before');
      const clip=Array.from(stories.querySelectorAll('[data-vanta-story-scroll]')).filter(n=>n.contains(circle));
      const hatTop=circle.getBoundingClientRect().bottom-parseFloat(hat.bottom)-parseFloat(hat.height);
      const feedPaintRoom=Array.from(home.querySelectorAll('[data-vanta-home-feed-paint] [data-vanta-avatar]')).every(avatar=>{
        const box=avatar.getBoundingClientRect();
        const style=getComputedStyle(avatar,'::before');
        const top=box.bottom-parseFloat(style.bottom)-parseFloat(style.height);
        return avatar.closest('[data-vanta-home-feed-paint]').getBoundingClientRect().top<=top+1;
      });
      return {on,off,paintRoom:clip.every(n=>n.getBoundingClientRect().top<=hatTop+1),feedPaintRoom,
        noFrame:!stories.querySelector('[data-festive-avatar-frame]')};
    })()`;
    const verifyGeometry = async label => {
      const geometry=await evaluate(statusGeometry);
      assert.deepEqual(geometry.on,geometry.off,label+' status and feed geometry must be identical with effects on/off');
      assert.ok(geometry.paintRoom && geometry.feedPaintRoom && geometry.noFrame,label+' hat has paint room without a festive ring');
      return geometry.on;
    };
    await sleep(350);
    await verifyGeometry('Browser');
    // Emulate the same native Android safe-area CSS used on edge-to-edge Home.
    // This is a browser simulation, not a physical device test.
    await evaluate(`document.documentElement.classList.add('vanta-native-global-edge','vanta-native-android');document.documentElement.style.setProperty('--vanta-edge-safe-top','28px');document.documentElement.style.setProperty('--vanta-edge-safe-bottom','24px');true`);
    await verifyGeometry('Native Android safe-area simulation');
    await evaluate(`document.querySelector('[data-vanta-page="home"]').removeAttribute('data-vanta-home-christmas')`);
    await screenshot('home-android-celebrations-off');
    await evaluate(`document.querySelector('[data-vanta-page="home"]').setAttribute('data-vanta-home-christmas','on')`);
    await screenshot('home-android-celebrations-on');
    await evaluate(`document.documentElement.classList.remove('vanta-native-global-edge','vanta-native-android');document.documentElement.style.removeProperty('--vanta-edge-safe-top');document.documentElement.style.removeProperty('--vanta-edge-safe-bottom');true`);

    const dates = await evaluate('Array.from(document.querySelectorAll("time[datetime]")).map(t=>({date:t.dateTime,text:t.textContent,title:t.title}))');
    const old = dates.find(t=>t.date===originalDate);
    assert.ok(old && !/\d+d$/.test(old.text) && old.title,'older publication shows a calendar date and accessible full timestamp');
    assert.ok(dates.some(t=>t.date===previousYear && t.text.includes(String(new Date(previousYear).getFullYear()))),'previous-year publication shows its year');
    await until(()=>evaluate('Array.from(document.images).some(img=>img.src.includes("fixture-poster.webp")&&img.naturalWidth>0)'),'real poster retained on unavailable video');
    await screenshot('home-static');
    // Enable regular motion, verify the short effect, then confirm it ends.
    // The five-minute interval and interruption/resume timing are covered by
    // the deterministic fake-timer unit tests without waiting five real minutes.
    await cdp('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]});
    await until(()=>evaluate('Boolean(document.querySelector('+JSON.stringify(snowLayer)+'))'),'Home snowfall burst starts');
    assert.equal(await evaluate('getComputedStyle(document.querySelector('+JSON.stringify(snowLayer)+')).pointerEvents'),'none');
    assert.equal(await evaluate('document.querySelector('+JSON.stringify(snowLayer)+').getAttribute("aria-hidden")'),'true');
    await sleep(1800);
    await screenshot('home-snowfall');
    await until(async()=>!(await evaluate('Boolean(document.querySelector('+JSON.stringify(snowLayer)+'))')),'finite snowfall ends');
    await navigate('/discover');
    await until(()=>evaluate('document.body.innerText.includes("Explore Christmas posts")'),'Christmas hub remains available from Discover');
    await navigate('/home');
    await until(()=>evaluate('Boolean(document.querySelector('+JSON.stringify(christmasHome)+'))'),'Home after return');
    await sleep(400);
    assert.equal(await evaluate('Boolean(document.querySelector('+JSON.stringify(snowLayer)+'))'),false,'returning within five minutes does not replay snowfall');
    await navigate('/discover');
    await until(()=>evaluate('Array.from(document.querySelectorAll("a")).some(a=>a.textContent.trim()==="Explore Christmas posts")'),'Discover link to Christmas hub');
    await evaluate('Array.from(document.querySelectorAll("a")).find(a=>a.textContent.trim()==="Explore Christmas posts").click()');
    await until(()=>evaluate('Boolean(document.querySelector("[data-vanta-christmas-hub] h1")) && document.body.innerText.includes("Christmas with friends")'),'Discover opens Christmas hub with community posts');
    await until(()=>evaluate(`Boolean(document.querySelector('[data-vanta-christmas-hub] a[href="/reels/holiday-reel"] img')?.naturalWidth)`),'holiday Reel poster');
    assert.ok(christmasReads > 0);
    const hubPath = await evaluate('location.pathname');
    await screenshot('christmas-hub-mobile');
    await evaluate('Array.from(document.querySelectorAll("[data-vanta-christmas-hub] button")).find(b=>b.textContent.trim()==="Share your Christmas").click()');
    await until(()=>evaluate(`document.querySelector('textarea[aria-label="Post content"]')?.value === ${JSON.stringify(christmasGreeting+'\n\n#Christmas')}`),'assigned greeting prefilled in composer');
    await input('textarea[aria-label="Post content"]','My own holiday message #Christmas');
    assert.equal(await evaluate(`document.querySelector('textarea[aria-label="Post content"]').value`),'My own holiday message #Christmas');
    assert.ok(noPostPublished(),'opening and editing a greeting never publishes it');
    await evaluate(`(async () => {
      const response = await fetch('/celebrations/christmas-banner.webp');
      const image = await createImageBitmap(await response.blob());
      const canvas = document.createElement('canvas');
      canvas.width = 480; canvas.height = 240;
      canvas.getContext('2d').drawImage(image,0,0,480,240);
      image.close();
      const png = await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
      const files = new DataTransfer();
      files.items.add(new File([png],'celebration-fixture.png',{type:'image/png'}));
      const input = document.querySelector('input[type=file][multiple][aria-hidden=true]');
      input.files = files.files;
      input.dispatchEvent(new Event('change',{bubbles:true}));
    })()`);
    const frameVisible = `Boolean(document.querySelector('img[src="/celebrations/christmas-frame.svg"]')?.naturalWidth)`;
    await until(()=>evaluate(frameVisible),'festive frame preview on a photo');
    await screenshot('christmas-composer-mobile');
    await evaluate('Array.from(document.querySelectorAll("button")).find(b=>b.textContent.trim()==="Remove frame").click()');
    await until(async()=>!(await evaluate(frameVisible)),'remove festive frame');
    assert.ok(noPostPublished(),'editing a photo frame never publishes a post');
    await navigate('/settings/appearance');
    await until(()=>evaluate('document.querySelector('+JSON.stringify(toggle)+')?.getAttribute("aria-checked")==="true"'),'default-on remains enabled');
    await captureInteractionMotion();
    await evaluate('document.querySelector('+JSON.stringify(toggle)+').click()');
    await until(()=>evaluate('localStorage.getItem('+JSON.stringify(preferenceKey)+')==="off"'),'explicit opt-out stored');
    const switchMotion=(await motionRecords()).find(row=>row.thumb);
    assert.ok(switchMotion,'Production SettingsToggle thumb receives squash motion');
    assert.equal(switchMotion.duration,210);
    assert.equal(switchMotion.frames[1].scale,'1.18 0.84');
    assert.equal(switchMotion.frames.at(-1).scale,'1 1');
    const reads=activeReads;
    await navigate('/home');
    await until(()=>evaluate('Boolean(document.querySelector("[data-vanta-page=home] [data-story-card=own]"))'),'Home after opt-out');
    await sleep(350);
    assert.equal(await evaluate('Boolean(document.querySelector('+JSON.stringify(christmasHome)+'))'),false,'explicit opt-out removes Christmas hats');
    assert.equal(await evaluate('Boolean(document.querySelector('+JSON.stringify(snowLayer)+'))'),false,'explicit opt-out prevents snow');
    assert.equal(activeReads,reads,'no Home celebration reads after opt-out');
    await openMotionMenu('[aria-label="Feed options"]','#home-feed-options','Feed filter dropdown');
    await sleep(250);
    // Compare the recorded pivot with the settled geometry of the actual trigger and menu.
    const actualOrigin = await evaluate(`(() => {
      const a=document.querySelector('[aria-label="Feed options"]').getBoundingClientRect();
      const p=document.querySelector('#home-feed-options').getBoundingClientRect();
      const pct=(v,b,size)=>Math.round(Math.max(0,Math.min(100,(v-b)/size*100))*100)/100;
      return pct(a.left+a.width/2,p.left,p.width)+'% '+pct(a.top+a.height/2,p.top,p.height)+'%';
    })()`);
    assert.equal((await motionRecords()).find(row=>row.id==='home-feed-options').frames[0].origin,actualOrigin);
    await screenshot('feed-origin-menu');
    await evaluate('document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true}))');
    await until(()=>evaluate('document.querySelector("#home-feed-options").hidden && document.activeElement.getAttribute("aria-label")==="Feed options"'),'Escape closes and restores focus');
    await until(()=>evaluate(`Boolean(document.querySelector('[aria-label="More post options"]'))`),'Synthetic post more action');
    await openMotionMenu('[aria-label="More post options"]','section[data-vanta-origin-menu][aria-label="Post options"]','Post three-dot menu');
    await evaluate(`document.querySelector('[aria-label="Close post options"]').click()`);
    await until(()=>evaluate(`!document.querySelector('section[data-vanta-origin-menu][aria-label="Post options"]')`),'Post menu dismissed');
    await navigate('/discover');
    await until(()=>evaluate('Boolean(document.querySelector("[data-vanta-page=discover]"))'),'Discover after opt-out');
    await sleep(350);
    assert.equal(await evaluate('Boolean(document.querySelector("[data-festive-logo]"))'),false);
    assert.equal(activeReads,reads,'no polling after opt-out');
    await openMotionMenu('[aria-label="Open menu"]','aside[data-vanta-origin-menu][aria-label="VANTA navigation"]','Hamburger navigation');
    await evaluate(`document.querySelector('aside[aria-label="VANTA navigation"] button[aria-label="Close menu"]').click()`);
    await until(()=>evaluate(`!document.querySelector('aside[aria-label="VANTA navigation"]')`),'Navigation drawer dismissed');
    console.log('INTERACTION_MOTION_BROWSER_QA '+JSON.stringify({settingsThumb:true,feedDropdown:true,originGeometry:true,threeDotMenu:true,hamburger:true,escapeFocus:true,osReducedMotion:true,androidViewportSimulation:true}));
    const previousChristmasReads=christmasReads;
    await navigate(hubPath);
    await until(()=>evaluate('document.body.innerText.includes("Turn on Seasons & Celebrations")'),'direct hub link respects opt-out');
    assert.equal(christmasReads,previousChristmasReads,'opt-out never loads holiday posts');
    await navigate('/settings/appearance');
    await until(()=>evaluate('document.querySelector('+JSON.stringify(toggle)+')?.getAttribute("aria-checked")==="false" && !document.querySelector('+JSON.stringify(toggle)+').disabled'),'explicit opt-out survives navigation and hydration');
    await evaluate('document.querySelector('+JSON.stringify(toggle)+').click()');
    await until(()=>evaluate('localStorage.getItem('+JSON.stringify(preferenceKey)+')==="on"'),'explicit re-enable stored');
    await navigate('/discover');
    await until(()=>evaluate('Boolean(document.querySelector("[data-vanta-page=discover] header [data-festive-logo=christmas]"))'),'re-enable restores eligible celebrations');
    // Exercise a crowded tray with actual viewed/unviewed story segments and
    // horizontal scrolling. The layout must still be unchanged by hats.
    crowdedStories=true;
    await cdp('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
    await navigate('/home');
    await until(()=>evaluate('Boolean(document.querySelector('+JSON.stringify(christmasHome)+')) && document.querySelectorAll("[data-vanta-story-circle]").length>=9 && Boolean(document.querySelector("[data-vanta-home-feed-card] [data-vanta-avatar]"))'),'crowded story tray');
    await sleep(350);
    await verifyGeometry('Crowded tray');
    const scrollState = await evaluate(`(() => {
      const scrollers=Array.from(document.querySelectorAll('[data-vanta-story-scroll]'));
      const el=scrollers.find(n=>n.scrollWidth>n.clientWidth+20);
      if (!el) return null;
      el.scrollLeft=120;
      return {left:el.scrollLeft,range:el.scrollWidth-el.clientWidth};
    })()`);
    assert.ok(scrollState?.left>0,'story row still scrolls horizontally');
    await verifyGeometry('Scrolled story tray');
    await screenshot('home-crowded-stories');
    // Admin edit, explicit conflict handling, emergency disable, and delete.
    await navigate('/admin/celebrations');
    await until(()=>evaluate('Boolean(document.querySelector("[data-celebration-editor]"))'),'reload saved admin state');
    await input(editor+' input[maxlength="80"]','Updated Christmas');
    conflict=true; await click('Save celebration configuration');
    await until(()=>evaluate('document.body.innerText.includes("Celebrations changed")'),'stale write error displayed');
    assert.equal(writes,1);
    await click('Reload saved');
    await until(()=>evaluate('document.querySelector("[data-celebration-editor] input[maxlength=\\"80\\"]")?.value==="Synthetic Christmas"'),'reloaded canonical value');
    await input(editor+' input[maxlength="80"]','Updated Christmas');
    await save(2);assert.equal(config.celebrations[0].title,'Updated Christmas');
    await click('Disable all now');
    await until(()=>writes===3,'emergency disable saved');
    assert.equal(config.enabled,false);
    await until(()=>evaluate('document.body.innerText.includes("All celebrations disabled")'),'disable confirmation');
    await evaluate('document.querySelector("[data-celebration-editor] button[aria-label^=Remove]").click()');
    await until(()=>evaluate('!document.querySelector("[data-celebration-editor]")'),'event removed from draft');
    await save(4);assert.deepEqual(config.celebrations,[]);
    await cdp('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});
    await screenshot('admin-desktop');
    console.log('CELEBRATION_BROWSER_QA '+JSON.stringify({layout,mobile:true,desktop:true,create:true,edit:true,conflict:true,disable:true,delete:true,defaultOn:true,optIn:true,optOut:true,homePlacement:true,homeHats:true,normalStatusRing:true,statusLayoutParity:true,androidSafeAreaSimulation:true,crowdedStoryScroll:true,homeSnowfall:true,homeAndDiscover:true,reducedMotion:true,accentIsolation:true}));
  } catch(error) {
    await screenshot('failure').catch(()=>{});
    console.log('CELEBRATION_BROWSER_DIAGNOSTICS '+JSON.stringify({requests:requests.slice(-35),page:await evaluate('({path:location.pathname,text:document.body.innerText.slice(0,1200)})').catch(()=>null)}));
    throw error;
  }
} finally {
  ws?.close();
  if (browser && browser.exitCode === null) browser.kill('SIGTERM');
  if (app && app.exitCode === null) { try { process.kill(-app.pid, 'SIGTERM'); } catch {} }
  api.closeAllConnections?.();
  await new Promise(resolve => api.close(resolve));
  await rm(profile, { recursive: true, force: true }).catch(() => {});
}
