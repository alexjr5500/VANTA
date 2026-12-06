// Synthetic accounts, real auth/age service and ephemeral DB. No production URLs.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const origin='http://127.0.0.1:3000', hosted=process.env.VANTA_HOSTED_AGE_QA==='true', api=hosted?origin:'http://127.0.0.1:5000';
const publicOrigin='https://age-qa-https-qa.up.railway.app';
const gateHeaders=hosted?{Host:new URL(publicOrigin).host,Origin:publicOrigin}:{};
let cookie='';
if(hosted){
  const unauth=await fetch(origin,{headers:gateHeaders});assert.equal(unauth.status,200);
  assert.ok(!(await unauth.text()).includes('const accounts='));
  assert.equal((await fetch(origin+'/api/auth/age-review',{headers:gateHeaders})).status,401);
  assert.equal((await fetch(origin+'/__qa_image/id',{headers:gateHeaders})).headers.get('content-type'),'text/html; charset=utf-8');
  const login=await fetch(origin+'/__qa_login',{method:'POST',headers:{...gateHeaders,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({code:process.env.VANTA_AGE_QA_ACCESS_CODE}),redirect:'manual'});
  assert.equal(login.status,303);
  const setCookie=login.headers.get('set-cookie');assert.ok(setCookie.includes('Secure')&&setCookie.includes('HttpOnly')&&setCookie.includes('SameSite=Strict'));
  cookie=setCookie.split(';')[0];
  assert.equal((await fetch(origin+'/__qa_image/id',{headers:{...gateHeaders,Cookie:cookie}})).headers.get('content-type'),'image/png');
  assert.equal((await fetch(origin+'/__qa_login',{method:'POST',headers:{...gateHeaders,Origin:'https://example.invalid'},body:'code=wrong'})).status,403);
}
const headers={...gateHeaders,...(cookie?{Cookie:cookie}:{})};
async function fixtureImage(name){
  if(!hosted)return readFile('qa-age-android-images/'+name+'.png');
  const response=await fetch(origin+'/__qa_image/'+(name==='synthetic-selfie'?'selfie':'id'),{headers});
  assert.equal(response.status,200);assert.equal(response.headers.get('content-type'),'image/png');
  return Buffer.from(await response.arrayBuffer());
}
const page=await (await fetch(origin,{headers})).text();
const match=page.match(/const accounts=(.*?);for\(const/);
assert.ok(match,'Local QA launcher missing');
const accounts=JSON.parse(match[1]);
async function call(who,path,body){
  const r=await fetch(api+path,{method:body?'POST':'GET',headers:{...headers,Authorization:'Bearer '+accounts[who].token,...(body&&!(body instanceof FormData)?{'Content-Type':'application/json'}:{})},body:body instanceof FormData?body:body?JSON.stringify(body):undefined});
  return {code:r.status,body:await r.json()};
}
async function submit(who){
  const form=new FormData();form.append('dateOfBirth','1990-01-02');form.append('acknowledged','true');
  for(const [field,name] of [['selfie','synthetic-selfie'],['identityDocument','synthetic-id']]){
    form.append(field,new Blob([await fixtureImage(name)],{type:'image/png'}),name+'.png');
  }
  const r=await call(who,'/api/auth/age-review',form);assert.equal(r.code,201);return r.body.review.id;
}
assert.equal((await fetch(origin+'/account/age-eligibility',{headers})).status,200);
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
