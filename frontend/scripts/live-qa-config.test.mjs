import test from 'node:test';
import assert from 'node:assert/strict';
import { liveQaConfig } from './live-qa-config.mjs';
const good = {
  NEXT_PUBLIC_VANTA_LIVE_QA:'1',
  NEXT_PUBLIC_API_URL:'https://qa-api.example.test',
  NEXT_PUBLIC_SOCKET_URL:'https://qa-api.example.test',
  VANTA_LIVE_QA_EXPECTED_API_ORIGIN:'https://qa-api.example.test',
  VANTA_LIVE_QA_PRODUCTION_API_ORIGIN:'https://vanta-nu.vercel.app',
  NEXT_PUBLIC_LIVEKIT_URL:'wss://qa-example.livekit.cloud',
  VANTA_LIVE_QA_TEST_LIVEKIT_HOST:'qa-example.livekit.cloud',
  VANTA_LIVE_QA_PRODUCTION_LIVEKIT_HOST:'production-example.livekit.cloud'
};
test('normal builds are unchanged',()=>assert.equal(liveQaConfig({}),null));
test('QA emits narrowly scoped network CSP',()=>{
  const result=liveQaConfig(good);
  assert.equal(result.api,good.NEXT_PUBLIC_API_URL);
  assert.equal(result.rtc,good.NEXT_PUBLIC_LIVEKIT_URL);
  assert.match(result.csp,/connect-src 'self' https:\/\/qa-api\.example\.test wss:\/\/qa-api\.example\.test wss:\/\/qa-example\.livekit\.cloud/);
  assert.ok(!result.csp.includes('production-example'));
  assert.ok(!result.csp.includes('gomine.social'));
  assert.ok(result.csp.includes("frame-src 'none'"));
});
for (const [name,changes] of Object.entries({
  'missing endpoint':{NEXT_PUBLIC_API_URL:undefined},
  'internal endpoint':{NEXT_PUBLIC_API_URL:'https://backend.railway.internal'},
  'wrong socket':{NEXT_PUBLIC_SOCKET_URL:'https://other.example.test'},
  'production API':{NEXT_PUBLIC_API_URL:good.VANTA_LIVE_QA_PRODUCTION_API_ORIGIN,NEXT_PUBLIC_SOCKET_URL:good.VANTA_LIVE_QA_PRODUCTION_API_ORIGIN,VANTA_LIVE_QA_EXPECTED_API_ORIGIN:good.VANTA_LIVE_QA_PRODUCTION_API_ORIGIN},
  'production media':{NEXT_PUBLIC_LIVEKIT_URL:'wss://production-example.livekit.cloud'},
  'identical media projects':{VANTA_LIVE_QA_PRODUCTION_LIVEKIT_HOST:good.VANTA_LIVE_QA_TEST_LIVEKIT_HOST},
  'inherited database':{DATABASE_URL:'fixture'},
  'inherited payments':{STRIPE_SECRET_KEY:'fixture'},
  'inherited Firebase':{NEXT_PUBLIC_FIREBASE_PROJECT_ID:'fixture'},
  'inherited LiveKit secret':{LIVEKIT_API_SECRET:'fixture'},
  'URL query':{NEXT_PUBLIC_API_URL:'https://qa-api.example.test/?token=fixture'},
  'missing production comparison':{VANTA_LIVE_QA_PRODUCTION_API_ORIGIN:undefined}
})) test('reject '+name,()=>assert.throws(()=>liveQaConfig({...good,...changes}),/LIVE QA build blocked/));
