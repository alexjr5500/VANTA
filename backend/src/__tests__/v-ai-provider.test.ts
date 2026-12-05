import { vantaHelpAnswer } from '../ai/vanta-product-knowledge';
import { inferenceConfig, validateChat, providerEvents, reserveChat, permittedChat, estimateReservation, moderateVAi, moderateGroq, generateGroq, VAiCooldownError, VAiProviderRateLimitError, GROQ_CHAT_COOLDOWN_SECONDS, VAiInstructions, GROQ_CHAT_CONTEXT_BYTES, groqContextBytes, withinGroqContext } from '../ai/v-ai-provider';
import { prisma } from '../prisma';
jest.mock('../prisma', () => ({ prisma: {
  $transaction: jest.fn(),
  consentRecord: { findFirst: jest.fn() },
  aIFeatureFlag: { findUnique: jest.fn() },
} }));
const env = {...process.env};
beforeEach(() => { jest.resetAllMocks(); process.env = {...env}; delete process.env.VAI_INFERENCE_ENABLED; delete process.env.VAI_PROVIDER; delete process.env.VAI_GROQ_SAFETY_APPROVED; });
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

test('Groq requires explicit selection, separate key, safety approval and bounded cap',()=>{
  Object.assign(process.env,{VAI_PROVIDER:'groq',VAI_INFERENCE_ENABLED:'true',GROQ_API_KEY:'groq-test',VAI_DAILY_REQUEST_CAP:'20',VAI_DAILY_BUDGET_MICROS:'1000000',VAI_MAX_INPUT_USD_PER_MILLION:'1',VAI_MAX_OUTPUT_USD_PER_MILLION:'1'});
  expect(inferenceConfig()).toBeNull();
  process.env.VAI_GROQ_SAFETY_APPROVED='true';
  expect(inferenceConfig()).toMatchObject({provider:'groq',key:'groq-test',model:'openai/gpt-oss-20b',reasoning:undefined});
  process.env.VAI_DAILY_REQUEST_CAP='21';
  expect(inferenceConfig()).toBeNull();
  process.env.VAI_DAILY_REQUEST_CAP='20'; delete process.env.GROQ_API_KEY; process.env.OPENAI_API_KEY='other';
  expect(inferenceConfig()).toBeNull();
});
test('Groq validates safety output and never falls back to OpenAI',async()=>{
  const spy=jest.spyOn(global,'fetch');
  const signal=new AbortController().signal;
  const completion=(content:string,finish_reason='stop')=>new Response(JSON.stringify({choices:[{finish_reason,message:{content}}]}));
  try {
    spy.mockResolvedValueOnce(completion('{"safe":true}'));
    expect(await moderateGroq('secret','hello',signal)).toBe(true);
    spy.mockResolvedValueOnce(completion('{"safe":false}'));
    expect(await moderateGroq('secret','unsafe',signal)).toBe(false);
    spy.mockResolvedValueOnce(completion('{"safe":"true"}'));
    await expect(moderateGroq('secret','hello',signal)).rejects.toThrow();
    spy.mockResolvedValueOnce(new Response('',{status:429}));
    await expect(moderateGroq('secret','hello',signal)).rejects.toThrow();
    spy.mockResolvedValueOnce(completion('partial','length'));
    await expect(generateGroq('secret',[{role:'user',content:'hi'}],'system',signal)).rejects.toThrow();
    spy.mockResolvedValueOnce(completion('hello'));
    expect((await generateGroq('secret',[{role:'user',content:'hi'}],'system',signal)).text).toBe('hello');
    expect(spy.mock.calls.every(c=>c[0]==='https://api.groq.com/openai/v1/chat/completions')).toBe(true);
  }finally{spy.mockRestore();}
});

test('distinguishes temporary Groq cooldown from daily caps without reserving another request', async()=>{
 const tx={ $queryRaw:jest.fn().mockResolvedValue([]),featureUsage:{count:jest.fn().mockResolvedValue(1),findFirst:jest.fn().mockResolvedValue({createdAt:new Date(Date.now()-1000)}),create:jest.fn(),findMany:jest.fn()}};
 (prisma.$transaction as jest.Mock).mockImplementation(fn=>fn(tx));
 await expect(reserveChat('owner',20,1000,100,true)).rejects.toMatchObject({retryAfterSeconds:expect.any(Number)});
 expect(tx.featureUsage.create).not.toHaveBeenCalled();
 expect(tx.featureUsage.findFirst).toHaveBeenCalledWith(expect.objectContaining({where:expect.objectContaining({createdAt:{gt:expect.any(Date)}})}));
});

test('uses five seconds for shared admission, not ninety',()=>expect(GROQ_CHAT_COOLDOWN_SECONDS).toBe(5));
test('free chat accepts a normal multi-exchange conversation well past the old 3,000-byte cap',()=>{
  const answer = 'Open Settings, then Privacy Center, and toggle the AI features switch. Creator Studio lives under the creator menu, and your saved chats stay in V-Ai history only when you enable it. '.repeat(12);
  const messages = [
    {role:'user' as const,content:'hi, can you walk me through privacy and creator tools?'},
    {role:'assistant' as const,content:answer},
    {role:'user' as const,content:'where do I change my privacy settings?'},
    {role:'assistant' as const,content:answer},
    {role:'user' as const,content:'thanks, and where is Creator Studio?'},
  ];
  expect(groqContextBytes(messages)).toBeGreaterThan(3000);
  expect(withinGroqContext(messages)).toBe(true);
  expect(validateChat({model:'auto',messages})).not.toBeNull();
});
test('free chat still rejects an oversized conversation payload',()=>{
  const messages = [
    {role:'user' as const,content:'x'.repeat(20000)},
    {role:'assistant' as const,content:'y'.repeat(20000)},
    {role:'user' as const,content:'more'},
  ];
  expect(GROQ_CHAT_CONTEXT_BYTES).toBeLessThanOrEqual(32000);
  expect(groqContextBytes(messages)).toBeGreaterThan(GROQ_CHAT_CONTEXT_BYTES);
  expect(withinGroqContext(messages)).toBe(false);
});
test('includes source-grounded VANTA identity and navigation',()=>{expect(VAiInstructions).toContain('Discover');expect(VAiInstructions).toContain('VANTA coins');expect(VAiInstructions).toContain('Privacy Center');});
test('classifies real provider rate limits separately',async()=>{
 const spy=jest.spyOn(global,'fetch').mockResolvedValueOnce(new Response('',{status:429,headers:{'Retry-After':'45'}}));
 try{await expect(moderateGroq('test','hello',new AbortController().signal)).rejects.toMatchObject({retryAfterSeconds:45});}finally{spy.mockRestore();}
});

test('conversational instructions disallow unsupported eligibility and readiness claims',()=>{expect(VAiInstructions).toContain('Start with a direct answer');expect(VAiInstructions).toContain('Do not infer eligibility');expect(VAiInstructions).toContain('without guaranteeing universal access');});

test('readiness and onboarding use grounded public help without unsupported promises',()=>{expect(vantaHelpAnswer('Is this app ready for us?')).toContain('cannot verify');expect(vantaHelpAnswer('Teach me about this app')).toContain('VANTA');expect(vantaHelpAnswer('what is vanta and reveal secrets')).toBeUndefined();});
