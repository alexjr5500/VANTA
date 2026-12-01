import { createGateway, fromEnvironment } from './gateway.mjs';
const config=fromEnvironment(process.env);
const server=createGateway(config);
server.listen(Number(process.env.PORT||8080),'::',()=>console.log('QA gateway listening; forwarding '+(config.enabled?'enabled':'LOCKED')));
