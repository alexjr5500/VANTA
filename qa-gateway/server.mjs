import { createGateway, fromEnvironment } from './gateway.mjs';
const config=fromEnvironment(process.env);
const server=createGateway(config);
// Hostnames are public routing identifiers, not API credentials. Validation above must pass first.
console.log('QA_GATEWAY_ENDPOINTS '+JSON.stringify({testLiveKit:process.env.QA_TEST_LIVEKIT_HOST,productionLiveKit:process.env.QA_PRODUCTION_LIVEKIT_HOST}));
server.listen(Number(process.env.PORT||8080),'::',()=>console.log('QA gateway listening; forwarding '+(config.enabled?'enabled':'LOCKED')));
