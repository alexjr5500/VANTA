import { createGateway, fromEnvironment } from './gateway.mjs';
import { probePrivateGateway } from './private-probe.mjs';
import { syntheticCredentials } from './synthetic-accounts.mjs';
const config=fromEnvironment(process.env);
const accounts=syntheticCredentials(process.env);
if (process.env.QA_PRIVATE_PROBE !== 'required') throw Error('QA private probe is mandatory');
if (config.enabled && accounts) throw Error('Provision only while locked');
if (!/^[a-f0-9]{64}$/i.test(config.secret||'') || new Set(config.secret).size<12) throw Error('Missing or invalid tester credential');
await probePrivateGateway({...config,enabled:false},accounts);
const server=createGateway(config);
// Hostnames are public routing identifiers, not API credentials. Validation above must pass first.
console.log('QA_GATEWAY_ENDPOINTS '+JSON.stringify({testLiveKit:process.env.QA_TEST_LIVEKIT_HOST,productionLiveKit:process.env.QA_PRODUCTION_LIVEKIT_HOST}));
server.listen(Number(process.env.PORT||8080),'::',()=>console.log('QA gateway listening; forwarding '+(config.enabled?'enabled':'LOCKED')));
