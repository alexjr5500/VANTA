import type { Response } from 'express';
import type { AuthRequest } from '../middleware/auth.middleware';
import { getVAiAccess } from '../controllers/v-ai.controller';
import { verificationService } from '../services/verification.service';
import { prisma } from '../prisma';
jest.mock('../services/verification.service', () => ({ verificationService: { checkCreatorStudioAccess: jest.fn() } }));
jest.mock('../prisma', () => ({ prisma: { aIFeatureFlag: { findUnique: jest.fn() }, consentRecord: { findFirst: jest.fn() } } }));
const check = verificationService.checkCreatorStudioAccess as jest.Mock;
const flag = prisma.aIFeatureFlag.findUnique as jest.Mock;
const previous = process.env.VAI_ENABLED;
beforeEach(() => { jest.resetAllMocks(); delete process.env.VAI_ENABLED; check.mockResolvedValue({allowed:true}); flag.mockResolvedValue(null); });
afterAll(() => { if (previous === undefined) delete process.env.VAI_ENABLED; else process.env.VAI_ENABLED = previous; });
async function call(userId?: string) {
  const req = { user: userId ? { userId } : undefined, query: { userId: 'other' } } as unknown as AuthRequest;
  const res = { setHeader: jest.fn(), status: jest.fn().mockReturnThis(), json: jest.fn() };
  await getVAiAccess(req, res as unknown as Response);
  return res;
}
test('rejects unauthenticated and disabled requests without checking membership', async () => {
  expect((await call()).status).toHaveBeenCalledWith(401);
  expect((await call('owner')).status).toHaveBeenCalledWith(404);
  expect(check).not.toHaveBeenCalled();
});
test('denies ineligible users, using only authenticated identity', async () => {
  process.env.VAI_ENABLED = 'true'; check.mockResolvedValue({allowed:false});
  expect((await call('owner')).status).toHaveBeenCalledWith(403);
  expect(check).toHaveBeenCalledWith('owner');
});
test('honours global disable and workspace kill switch', async () => {
  process.env.VAI_ENABLED = 'true'; flag.mockResolvedValueOnce({enabled:true}).mockResolvedValueOnce(null);
  expect((await call('owner')).status).toHaveBeenCalledWith(404);
  flag.mockResolvedValueOnce(null).mockResolvedValueOnce({enabled:false});
  expect((await call('owner')).status).toHaveBeenCalledWith(404);
});
test('fails closed when a verification dependency fails', async () => {
  process.env.VAI_ENABLED = 'true'; check.mockRejectedValue(new Error('offline'));
  expect((await call('owner')).status).toHaveBeenCalledWith(503);
  check.mockResolvedValue({allowed:true}); flag.mockRejectedValue(new Error('offline'));
  expect((await call('owner')).status).toHaveBeenCalledWith(503);
});
test('eligible preview exposes no inference and prevents cache', async () => {
  process.env.VAI_ENABLED = 'true';
  const res = await call('owner');
  expect(res.json).toHaveBeenCalledWith({allowed:true,mode:'preview',inference:false});
  expect(res.setHeader).toHaveBeenCalledWith('Cache-Control','private, no-store');
});

test('reports the active Groq provider and canonical consent before chat', async () => {
  const env = {...process.env};
  try {
    Object.assign(process.env,{VAI_ENABLED:'true',VAI_PROVIDER:'groq',VAI_INFERENCE_ENABLED:'true',VAI_GROQ_SAFETY_APPROVED:'true',GROQ_API_KEY:'test',VAI_DAILY_REQUEST_CAP:'20',VAI_DAILY_BUDGET_MICROS:'1000000',VAI_MAX_INPUT_USD_PER_MILLION:'1',VAI_MAX_OUTPUT_USD_PER_MILLION:'1'});
    const consent = prisma.consentRecord.findFirst as jest.Mock;
    consent.mockResolvedValue(null);
    expect((await call('owner')).json).toHaveBeenCalledWith(expect.objectContaining({provider:'groq',consentGranted:false}));
    consent.mockResolvedValue({type:'aiFeatures',granted:true});
    expect((await call('owner')).json).toHaveBeenCalledWith(expect.objectContaining({provider:'groq',consentGranted:true}));
  } finally { process.env=env; }
});

test('Groq document and voice capabilities require separate approval flags',async()=>{
 const env={...process.env};try{Object.assign(process.env,{VAI_ENABLED:'true',VAI_PROVIDER:'groq',VAI_INFERENCE_ENABLED:'true',VAI_GROQ_SAFETY_APPROVED:'true',GROQ_API_KEY:'test',VAI_DAILY_REQUEST_CAP:'20',VAI_DAILY_BUDGET_MICROS:'1000000',VAI_MAX_INPUT_USD_PER_MILLION:'1',VAI_MAX_OUTPUT_USD_PER_MILLION:'1',VAI_DOCUMENT_ENABLED:'true',VAI_VOICE_ENABLED:'true',VAI_VOICE_RESERVATION_MICROS:'10000',VAI_GROQ_DOCUMENT_APPROVED:'false',VAI_GROQ_VOICE_APPROVED:'false'});(prisma.consentRecord.findFirst as jest.Mock).mockResolvedValue({type:'aiFeatures',granted:true});const first=await call('owner');expect(first.json.mock.calls[0][0].documents).toBeUndefined();expect(first.json.mock.calls[0][0].voice).toBeUndefined();Object.assign(process.env,{VAI_GROQ_DOCUMENT_APPROVED:'true',VAI_GROQ_VOICE_APPROVED:'true'});expect((await call('owner')).json).toHaveBeenCalledWith(expect.objectContaining({voice:true,documents:true}));}finally{process.env=env;}
});
