// Synthetic accounts, real auth/age service and ephemeral DB. No production URLs.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
const origin='http://127.0.0.1:3000', hosted=process.env.VANTA_HOSTED_AGE_QA==='true', api=hosted?origin:'http://127.0.0.1:5000';
const publicOrigin='https://age-qa-https-qa.up.railway.app';
const gateHeaders=hosted?{Host:new URL(publicOrigin).host,Origin:publicOrigin}:{};
// Node fetch rewrites Host for loopback URLs. Use HTTP transport for hosted
// fixture tests only, preserving the real public hostname and origin checks.
async function qaFetch(url,options={}){
  if(!hosted)return fetch(url,options);
  const target=new URL(url);
  assert.equal(target.origin,origin,'Hosted fixture transport must stay on loopback');
  const request=new Request(url,options);
  const headers=Object.fromEntries(request.headers);
  if(options.headers?.Host)headers.host=options.headers.Host;
  const body=request.body?Buffer.from(await request.arrayBuffer()):null;
  if(body)headers['content-length']=String(body.length);
  return new Promise((resolve,reject)=>{
    const req=httpRequest(target,{method:request.method,headers},res=>{
      const chunks=[];
      res.on('data',chunk=>chunks.push(chunk));
      res.on('error',reject);
      res.on('end',()=>{
        const status=res.statusCode;
        const responseBody=[204,205,304].includes(status)?null:Buffer.concat(chunks);
        resolve(new Response(responseBody,{status,headers:res.headers}));
      });
    });
    req.on('error',reject);
    req.setTimeout(15000,()=>req.destroy(new Error('QA request timed out')));
    req.end(body);
  });
}
let cookie='';
if(hosted){
  assert.equal((await qaFetch(origin,{headers:{...gateHeaders,Host:'wrong.example.invalid'}})).status,403);
  const unauth=await qaFetch(origin,{headers:gateHeaders});assert.equal(unauth.status,200);
  assert.equal(unauth.headers.get('referrer-policy'),'same-origin');
  assert.ok(!(await unauth.text()).includes('const accounts='));
  assert.equal((await qaFetch(origin+'/api/auth/age-review',{headers:gateHeaders})).status,401);
  assert.equal((await qaFetch(origin+'/__qa_image/id',{headers:gateHeaders})).headers.get('content-type'),'text/html; charset=utf-8');
  assert.equal((await qaFetch(origin+'/__qa_login',{method:'POST',headers:gateHeaders,body:'code=wrong'})).status,403);
  const nullOrigin=await qaFetch(origin+'/__qa_login',{method:'POST',headers:{...gateHeaders,Origin:'null'},body:'code=wrong'});
  assert.equal(nullOrigin.status,403);assert.equal(await nullOrigin.text(),'Wrong request origin');
  const login=await qaFetch(origin+'/__qa_login',{method:'POST',headers:{...gateHeaders,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({code:process.env.VANTA_AGE_QA_ACCESS_CODE}),redirect:'manual'});
  assert.equal(login.status,303);
  const setCookie=login.headers.get('set-cookie');assert.ok(setCookie.includes('Secure')&&setCookie.includes('HttpOnly')&&setCookie.includes('SameSite=Strict'));
  cookie=setCookie.split(';')[0];
  assert.equal((await qaFetch(origin+'/__qa_image/id',{headers:{...gateHeaders,Cookie:cookie}})).headers.get('content-type'),'image/png');
  assert.equal((await qaFetch(origin+'/__qa_login',{method:'POST',headers:{...gateHeaders,Origin:'https://example.invalid'},body:'code=wrong'})).status,403);
}
const headers={...gateHeaders,...(cookie?{Cookie:cookie}:{})};
async function fixtureImage(name){
  if(!hosted)return readFile('qa-age-android-images/'+name+'.png');
  const response=await qaFetch(origin+'/__qa_image/'+(name==='synthetic-selfie'?'selfie':'id'),{headers});
  assert.equal(response.status,200);assert.equal(response.headers.get('content-type'),'image/png');
  return Buffer.from(await response.arrayBuffer());
}
const page=await (await qaFetch(origin,{headers})).text();
const match=page.match(/const accounts=(.*?);for\(const/);
assert.ok(match,'Local QA launcher missing');
const accounts=JSON.parse(match[1]);
async function call(who,path,body){
  const r=await qaFetch(api+path,{method:body?'POST':'GET',headers:{...headers,Authorization:'Bearer '+accounts[who].token,...(body&&!(body instanceof FormData)?{'Content-Type':'application/json'}:{})},body:body instanceof FormData?body:body?JSON.stringify(body):undefined});
  return {code:r.status,body:await r.json()};
}
async function submit(who){
  const form=new FormData();form.append('dateOfBirth','1990-01-02');form.append('acknowledged','true');
  for(const [field,name] of [['selfie','synthetic-selfie'],['identityDocument','synthetic-id']]){
    form.append(field,new Blob([await fixtureImage(name)],{type:'image/png'}),name+'.png');
  }
  const r=await call(who,'/api/auth/age-review',form);assert.equal(r.code,201);return r.body.review.id;
}
assert.equal((await qaFetch(origin+'/account/age-eligibility',{headers})).status,200);
if(hosted){
  const bad=new FormData();bad.append('dateOfBirth','1990-01-02');bad.append('acknowledged','true');bad.append('selfie',new Blob([await fixtureImage('synthetic-id')],{type:'image/png'}),'bad.png');bad.append('identityDocument',new Blob([await fixtureImage('synthetic-id')],{type:'image/png'}),'synthetic-id.png');
  assert.equal((await call('owner','/api/auth/age-review',bad)).code,400);
}
assert.equal((await call('owner','/api/test/protected')).code,403);
const id=await submit('owner');
assert.equal((await call('other','/api/auth/age-review')).body.review,null);
assert.equal((await call('owner','/api/test/protected')).code,403);
const path='/api/admin/age-reviews/'+id;
assert.equal((await call('other',path+'/evidence',{})).code,403);
assert.equal((await call('reviewer',path+'/evidence',{})).code,200);
assert.equal((await call('reviewer',path+'/decision',{decision:'APPROVED',verifiedDob:'1990-01-02',confirmed:true})).code,200);
assert.equal((await call('owner','/api/auth/me')).body.user.ageEligibility,'adult');
assert.equal((await call('owner','/api/test/protected')).code,200);
const rejected=await submit('reject'), rejectPath='/api/admin/age-reviews/'+rejected;
assert.equal((await call('reviewer',rejectPath+'/evidence',{})).code,200);
assert.equal((await call('reviewer',rejectPath+'/decision',{decision:'REJECTED',confirmed:true})).code,200);
assert.equal((await call('reject','/api/test/protected')).code,403);
console.log((hosted?'AGE_ANDROID_HOSTED_FIXTURE_SMOKE':'AGE_ANDROID_LOCAL_FIXTURE_SMOKE')+': passed synthetic submit, isolation, approval and rejection; native device still requires acceptance.');
