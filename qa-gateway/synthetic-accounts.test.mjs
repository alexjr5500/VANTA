import test from 'node:test';
import assert from 'node:assert/strict';
import {syntheticCredentials} from './synthetic-accounts.mjs';
const env={QA_SYNTHETIC_PROVISION:'required',RAILWAY_PROJECT_ID:'9351616a-94c7-463d-b72c-a37ad3e08204',RAILWAY_ENVIRONMENT_ID:'bd92d192-403d-48d5-96b9-43756cb8d91a',QA_UPSTREAM:'http://vanta-live-qa-backend.railway.internal:8080',QA_GATEWAY_MODE:'locked',QA_HOST_PASSWORD:'Qa1!a2b3c4d5e6f7g8h9i0j1k2',QA_VIEWER_PASSWORD:'Qa2!z9y8x7w6v5u4t3s2r1q0p9'};
test('synthetic identities are ordinary fixed accounts and non-deliverable email addresses',()=>{const a=syntheticCredentials(env);assert.equal(a.length,2);assert.notEqual(a[0].password,a[1].password);assert.ok(a.every(x=>x.email.endsWith('@example.invalid')))});
test('refuse missing, reused or weak password and wrong scope',()=>{for(const patch of [{QA_HOST_PASSWORD:''},{QA_VIEWER_PASSWORD:env.QA_HOST_PASSWORD},{QA_HOST_PASSWORD:'short'},{QA_ACCESS_SECRET:env.QA_HOST_PASSWORD},{QA_GATEWAY_MODE:'enabled'},{RAILWAY_PROJECT_ID:'wrong'},{QA_UPSTREAM:'http://wrong.railway.internal:8080'}])assert.throws(()=>syntheticCredentials({...env,...patch}));assert.equal(syntheticCredentials({}),null)});
