// Test-only server-side issuer. No HTTP routes, user accounts, or VANTA DB.
const assert=require('node:assert/strict');
const CHANNEL=/^vanta-ci-[a-f0-9]{32}$/;
function createTestIssuer({appId,certificate,buildToken,publisher,subscriber,now=()=>Date.now()}){
  assert.match(appId,/^[a-f0-9]{32}$/i,'Dedicated Agora app ID required');
  assert.match(certificate,/^[a-f0-9]{32}$/i,'Dedicated Agora certificate required');
  assert.equal(typeof buildToken,'function');
  assert.notEqual(publisher,subscriber);
  return function issue(channel,role){
    assert.match(channel,CHANNEL,'Only generated CI channels allowed');
    // Fixed synthetic identities and roles, never from a browser request.
    const uid={host:101,viewer:102,guest:103,control:104}[role];
    assert.ok(Number.isInteger(uid),'Invalid CI identity');
    const publishing=role==='host'||role==='guest';
    const token=buildToken(appId,certificate,channel,uid,publishing?publisher:subscriber,300,300);
    assert.equal(typeof token,'string');assert.ok(token.startsWith('007'),'AccessToken2 required');
    return {provider:'agora',appId,channel,uid,token,role:role==='control'?'viewer':role,expiresAt:now()+300000};
  };
}
module.exports={createTestIssuer};
