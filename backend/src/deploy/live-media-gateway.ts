// Dedicated signaling admission process, colocated with the private LiveKit
// server. A trusted TLS ingress must expose ONLY this process to clients.
import { prisma } from '../prisma';
import { authorizeMediaAdmission } from '../security/live-media-admission';
import { createLiveMediaGateway } from '../services/live-media-gateway';

if (process.env.VANTA_LIVE_MEDIA_GATEWAY_ENABLED !== 'true') throw new Error('Explicit gateway activation required');
const key = process.env.LIVEKIT_API_KEY || '';
const secret = process.env.LIVEKIT_API_SECRET || '';
const upstream = process.env.LIVEKIT_PRIVATE_UPSTREAM || '';
const port = Number(process.env.VANTA_LIVE_MEDIA_GATEWAY_PORT || 7444);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid gateway port');
const server = createLiveMediaGateway({ key, secret, upstream, authorize: request => authorizeMediaAdmission(prisma, request) });
server.listen(port, '127.0.0.1', () => console.log('Live media admission gateway listening'));
function shutdown() {
  server.close(() => { void prisma.$disconnect().finally(() => process.exit(0)); });
  setTimeout(() => process.exit(1), 10000).unref();
}
process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
