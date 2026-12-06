// Synthetic accounts, real auth/age service and ephemeral DB. No production URLs.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const origin='http://127.0.0.1:3000', api='http://127.0.0.1:5000';
const page=await (await fetch(origin)).text();
const match=page.match(/const accounts=(.*?);for\(const/);
assert.ok(match,'Local QA launcher missing');
const accounts=JSON.parse(match[1]);
async function call(who,path,body){
  const r=await fetch(api+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+accounts[who].token,...(body&&!(body instanceof FormData)?{'Content-Type':'application/json'}:{})},body:body instanceof FormData?body:body?JSON.stringify(body):undefined});
  return {code:r.status,body:await r.json()};
}
async function submit(who){
  const form=new FormData();form.append('dateOfBirth','1990-01-02');form.append('acknowledged','true');
  for(const [field,name] of [['selfie','synthetic-selfie'],['identityDocument','synthetic-id']]){
    form.append(field,new Blob([await readFile('qa-age-android-images/'+name+'.png')],{type:'image/png'}),name+'.png');
  }
  const r=await call(who,'/api/auth/age-review',form);assert.equal(r.code,201);return r.body.review.id;
}
assert.equal((await fetch(origin+'/account/age-eligibility')).status,200);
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
console.log('AGE_ANDROID_LOCAL_FIXTURE_SMOKE: passed synthetic submit, isolation, approval and rejection; native device still requires acceptance.');
