// Public, unauthenticated regional checks. Never send private paths or tokens.
const api = 'https://api.globalping.io/v1/measurements';
const regions = ['NG','US','GB','SG'];
const targets = [
  ['vanta-nu.vercel.app', '/login'],
  ['vanta-frontend-production-26cc360d.up.railway.app', '/login'],
  ['vanta-production-7f6d.up.railway.app', '/health/ready'],
];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function json(url, options = {}) {
  const r = await fetch(url, { ...options, signal: AbortSignal.timeout(15_000), redirect: 'error' });
  if (!r.ok) throw new Error('monitoring API HTTP ' + r.status);
  return r.json();
}
async function measure([target,path],country) {
  const label = country + ' ' + target + path;
  try {
    const m = await json(api, { method: 'POST', headers: {'content-type':'application/json'},
      body: JSON.stringify({ type:'http', target, locations:[{country,limit:1}],
        measurementOptions:{protocol:'HTTPS',request:{method:'HEAD',path}} }) });
    if (!/^[A-Za-z0-9_-]+$/.test(m.id || '')) throw new Error('missing measurement ID');
    for (let i=0;i<15;i++) {
      await sleep(2000);
      const data=await json(api+'/'+m.id);
      if (data.status === 'in-progress') continue;
      const results = (data.results || []).filter(x=>x.probe?.country===country);
      if (!results.length) { console.log(label + ' UNKNOWN: no local probe'); return false; }
      const ok = results.every(x => x.result?.status==='finished' && x.result.statusCode>=200 && x.result.statusCode<300);
      console.log(label + ' ' + (ok?'PASS':'FAIL/UNKNOWN') + ' ' +
        results.map(x=>String(x.result?.statusCode ?? x.result?.status ?? 'unknown')).join(',') + ' measurement=' + m.id);
      return ok;
    }
    console.log(label+' UNKNOWN: measurement timed out'); return false;
  } catch (e) { console.log(label+' UNKNOWN: '+String(e.message).slice(0,120)); return false; }
}
const results=await Promise.all(targets.flatMap(target=>regions.map(country=>measure(target,country))));
if (results.some(x=>!x)) process.exitCode=1;
