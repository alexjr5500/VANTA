import { inferenceConfig, validateChat, providerEvents, reserveChat, permittedChat, estimateReservation, moderateVAi } from '../ai/v-ai-provider';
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
  Object.assign(process.env, { VAI_INFERENCE_ENABLED:'true', OPENAI_API_KEY:'test-placeholder', VAI_OPENAI_MODEL:'test-model', VAI_DAILY_REQUEST_CAP:'0', VAI_DAILY_BUDGET_MICROS:'1000000', VAI_MAX_INPUT_USD_PER_MILLION:'2', VAI_MAX_OUTPUT_USD_PER_MILLION:'10' });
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
  const tx = { $queryRaw:jest.fn().mockResolvedValue([]), featureUsage:{ count, findMany:jest.fn().mockResolvedValue([{metadata:JSON.stringify({reservedMicros:100})}]), create:jest.fn().mockResolvedValue({id:'reservation'}) } };
  (prisma.$transaction as jest.Mock).mockImplementation(fn => fn(tx));
  count.mockResolvedValueOnce(20).mockResolvedValueOnce(0);
  expect(await reserveChat('owner',20,1000,100)).toBeNull();
  count.mockResolvedValueOnce(0).mockResolvedValueOnce(10);
  expect(await reserveChat('owner',20,1000,100)).toBeNull();
  expect(tx.featureUsage.create).not.toHaveBeenCalled();
  count.mockResolvedValueOnce(1).mockResolvedValueOnce(1);
  expect(await reserveChat('owner',20,1000,100)).toEqual({id:'reservation'});
  expect(tx.$queryRaw).toHaveBeenCalledTimes(3);
  expect(tx.featureUsage.create).toHaveBeenCalledWith({data:{featureName:'v_ai_chat',actionType:'reserved',userId:'owner',metadata:JSON.stringify({reservedMicros:100})}});
});
test('decodes fragmented SSE events, including CRLF and multibyte text', async () => {
  const bytes = new TextEncoder().encode('data: {"type":"response.output_text.delta","delta":"hé"}\r\n\r\ndata: {"type":"response.completed"}\n\n');
  const stream = new ReadableStream<Uint8Array>({start(c){ for(const b of bytes)c.enqueue(Uint8Array.of(b)); c.close(); }});
  const events = [];
  for await (const e of providerEvents(stream)) events.push(e);
  expect(events).toEqual([{type:'response.output_text.delta',delta:'hé'},{type:'response.completed'}]);
});

test('rejects a reservation when estimated daily budget is exhausted and keeps previous reservations charged', async () => {
  const tx = { $queryRaw:jest.fn().mockResolvedValue([]), featureUsage:{
    count:jest.fn().mockResolvedValueOnce(1).mockResolvedValueOnce(0),
    findMany:jest.fn().mockResolvedValue([{metadata:JSON.stringify({reservedMicros:950})}]),
    create:jest.fn()
  }};
  (prisma.$transaction as jest.Mock).mockImplementation(fn => fn(tx));
  expect(await reserveChat('owner',20,1000,100)).toBeNull();
  expect(tx.featureUsage.create).not.toHaveBeenCalled();
  expect(estimateReservation([{role:'user',content:'hello'}],2,10)).toBeGreaterThan(20480);
});
test('moderation fails closed on flagged, unavailable and malformed responses', async () => {
  const spy = jest.spyOn(global,'fetch');
  try {
    const signal = new AbortController().signal;
    spy.mockResolvedValueOnce(new Response(JSON.stringify({results:[{flagged:true}]})));
    expect(await moderateVAi('test','text',signal)).toBe(false);
    spy.mockResolvedValueOnce(new Response(JSON.stringify({results:[{flagged:false}]})));
    expect(await moderateVAi('test','text',signal)).toBe(true);
    spy.mockResolvedValueOnce(new Response('{}'));
    await expect(moderateVAi('test','text',signal)).rejects.toThrow('Invalid moderation response');
    spy.mockResolvedValueOnce(new Response('',{status:503}));
    await expect(moderateVAi('test','text',signal)).rejects.toThrow('Moderation unavailable');
  } finally { spy.mockRestore(); }
});
