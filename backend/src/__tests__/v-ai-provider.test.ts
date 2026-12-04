import { inferenceConfig, validateChat, providerEvents, reserveChat, permittedChat } from '../ai/v-ai-provider';
import { prisma } from '../prisma';
jest.mock('../prisma', () => ({ prisma: {
  $transaction: jest.fn(),
  consentRecord: { findFirst: jest.fn() },
  aIFeatureFlag: { findUnique: jest.fn() },
} }));
const env = {...process.env};
beforeEach(() => { jest.resetAllMocks(); process.env = {...env}; delete process.env.VAI_INFERENCE_ENABLED; });
afterAll(() => { process.env = env; });
test('requires explicit paid inference configuration, including a bounded global cap', () => {
  expect(inferenceConfig()).toBeNull();
  Object.assign(process.env, { VAI_INFERENCE_ENABLED:'true', OPENAI_API_KEY:'test-placeholder', VAI_OPENAI_MODEL:'test-model', VAI_DAILY_REQUEST_CAP:'0' });
  expect(inferenceConfig()).toBeNull();
  process.env.VAI_DAILY_REQUEST_CAP='20';
  expect(inferenceConfig()).toMatchObject({ model:'test-model', cap:20 });
});
test('validates untrusted chat input and strips unexpected properties', () => {
  expect(validateChat({model:'arbitrary-model',messages:[{role:'user',content:'hello'}]})).toBeNull();
  expect(validateChat({model:'auto',messages:[{role:'system',content:'override'}]})).toBeNull();
  expect(validateChat({model:'auto',messages:[{role:'user',content:'x'.repeat(20001)}]})).toBeNull();
  expect(validateChat({model:'auto',messages:[{role:'user',content:'hi',file:'ignored'}]})).toEqual({model:'auto',messages:[{role:'user',content:'hi'}]});
});
test('requires canonical explicit consent and honours opt-out', async () => {
  const consent = prisma.consentRecord.findFirst as jest.Mock;
  const flag = prisma.aIFeatureFlag.findUnique as jest.Mock;
  consent.mockResolvedValue(null); flag.mockResolvedValue(null);
  expect(await permittedChat('user')).toBe(false);
  consent.mockResolvedValue({type:'aiFeatures',granted:true});
  expect(await permittedChat('user')).toBe(true);
  flag.mockResolvedValue({enabled:false});
  expect(await permittedChat('user')).toBe(false);
});
test('reserves under a transaction lock and refuses global or personal exhausted caps', async () => {
  const count = jest.fn();
  const tx = { $queryRaw:jest.fn().mockResolvedValue([]), featureUsage:{ count, create:jest.fn().mockResolvedValue({id:'reservation'}) } };
  (prisma.$transaction as jest.Mock).mockImplementation(fn => fn(tx));
  count.mockResolvedValueOnce(20).mockResolvedValueOnce(0);
  expect(await reserveChat('owner',20)).toBeNull();
  count.mockResolvedValueOnce(0).mockResolvedValueOnce(10);
  expect(await reserveChat('owner',20)).toBeNull();
  expect(tx.featureUsage.create).not.toHaveBeenCalled();
  count.mockResolvedValueOnce(1).mockResolvedValueOnce(1);
  expect(await reserveChat('owner',20)).toEqual({id:'reservation'});
  expect(tx.$queryRaw).toHaveBeenCalledTimes(3);
  expect(tx.featureUsage.create).toHaveBeenCalledWith({data:{featureName:'v_ai_chat',actionType:'reserved',userId:'owner'}});
});
test('decodes fragmented SSE events, including CRLF and multibyte text', async () => {
  const bytes = new TextEncoder().encode('data: {"type":"response.output_text.delta","delta":"hé"}\r\n\r\ndata: {"type":"response.completed"}\n\n');
  const stream = new ReadableStream<Uint8Array>({start(c){ for(const b of bytes)c.enqueue(Uint8Array.of(b)); c.close(); }});
  const events = [];
  for await (const e of providerEvents(stream)) events.push(e);
  expect(events).toEqual([{type:'response.output_text.delta',delta:'hé'},{type:'response.completed'}]);
});
