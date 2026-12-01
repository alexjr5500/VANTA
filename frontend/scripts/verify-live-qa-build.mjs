import { liveQaConfig } from './live-qa-config.mjs';
if (process.env.NEXT_PUBLIC_VANTA_LIVE_QA !== '1') throw Error('LIVE QA deployment blocked: explicit QA marker required');
if (process.env.VERCEL_PROJECT_ID !== 'prj_aGrLZtDKgYgZlypILrim2VVfRbN8') throw Error('LIVE QA deployment blocked: wrong Vercel project');
liveQaConfig();
console.log('Live QA frontend build configuration passed');
