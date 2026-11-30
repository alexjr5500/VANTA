const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createTestIssuer}=require('./agora-test-issuer.cjs');
const channel='vanta-ci-'+'a'.repeat(32);
test('fixed identities and five-minute server-side privileges',()=>{
 const calls=[];const issue=createTestIssuer({appId:'a'.repeat(32),certificate:'b'.repeat(32),buildToken:(...a)=>{calls.push(a);return '007synthetic';},publisher:1,subscriber:2,now:()=>1000});
 const h=issue(channel,'host'),v=issue(channel,'viewer');
 assert.equal(h.uid,101);assert.equal(v.uid,102);assert.equal(v.expiresAt,301000);
 assert.deepEqual(calls.map(c=>c.slice(2)),[[channel,101,1,300,300],[channel,102,2,300,300]]);
 assert.throws(()=>issue('production','host'));assert.throws(()=>issue(channel,'admin'));
});
