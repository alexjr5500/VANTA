import { localEngineConfig, moderateLocal, generateLocal, parseGuardDecision } from '../ai/v-ai-local';
import { inferenceConfig } from '../ai/v-ai-provider';
jest.mock('../prisma', () => ({prisma:{}}));
const original = {...process.env};
const config = {VAI_PROVIDER:'selfhosted', VAI_INFERENCE_ENABLED:'true', VAI_LOCAL_SAFETY_APPROVED:'true',
 VAI_LOCAL_CHAT_URL:'http://127.0.0.1:8080',VAI_LOCAL_SAFETY_URL:'http://127.0.0.1:8081',
 VAI_LOCAL_CHAT_MODEL:'chat', VAI_LOCAL_SAFETY_MODEL:'safety',VAI_LOCAL_ENGINE_TOKEN:'x'.repeat(32),
 VAI_DAILY_REQUEST_CAP:'100', VAI_DAILY_BUDGET_MICROS:'1000000000', VAI_MAX_INPUT_USD_PER_MILLION:'1',VAI_MAX_OUTPUT_USD_PER_MILLION:'1'};
beforeEach(()=>{process.env={...original,...config}; delete process.env.OPENAI_API_KEY;delete process.env.GROQ_API_KEY;});
afterEach(()=>jest.restoreAllMocks());
afterAll(()=>{process.env=original;});
const completion=(content:string,finish_reason='stop')=>new Response(JSON.stringify({choices:[{finish_reason,message:{content}}]}));
test('independent selection works without hosted provider keys or Groq daily ceiling',()=>{
 expect(inferenceConfig()).toMatchObject({provider:'selfhosted',model:'chat',cap:100});
 process.env.VAI_LOCAL_SAFETY_APPROVED='false';
 expect(inferenceConfig()).toBeNull();
});
test.each(['https://api.openai.com','http://api.groq.com:8080','http://127.0.0.1:8080/redirect','http://evil@127.0.0.1:8080','http://127.0.0.1:8080/?a=1','http://127.0.0.1:8081'])('rejects unapproved chat URL %s',url=>{
 process.env.VAI_LOCAL_CHAT_URL=url;
 expect(localEngineConfig()).toBeNull();
});
test('requires distinct safety model and private token',()=>{
 process.env.VAI_LOCAL_SAFETY_MODEL='chat'; expect(localEngineConfig()).toBeNull();
 process.env.VAI_LOCAL_SAFETY_MODEL='safety'; delete process.env.VAI_LOCAL_ENGINE_TOKEN; expect(localEngineConfig()).toBeNull();
});
test('only uses approved private endpoints and validates both safety decisions',async()=>{
 const engine=localEngineConfig()!,signal=new AbortController().signal;
 const fetcher=jest.spyOn(global,'fetch').mockResolvedValueOnce(completion('Safety: Safe\nCategories: None')).mockResolvedValueOnce(completion('hello')).mockResolvedValueOnce(completion('Safety: Unsafe\nCategories: Violent\nRefusal: No'));
 expect(await moderateLocal(engine,'hi',signal)).toBe(true);
 expect((await generateLocal(engine,[{role:'user',content:'hi'}],'system',signal)).text).toBe('hello');
 expect(await moderateLocal(engine,'hi',signal,'unsafe response')).toBe(false);
 expect(fetcher.mock.calls.map(c=>c[0])).toEqual(['http://127.0.0.1:8081/v1/chat/completions','http://127.0.0.1:8080/v1/chat/completions','http://127.0.0.1:8081/v1/chat/completions']);
 expect(fetcher.mock.calls.every(c=>c[1]?.redirect==='error')).toBe(true);
});
test('fails closed for malformed, unavailable and truncated results without cloud fallback',async()=>{
 const engine=localEngineConfig()!,signal=new AbortController().signal;
 const fetcher=jest.spyOn(global,'fetch').mockResolvedValueOnce(completion('{"safe":"true"}')).mockResolvedValueOnce(new Response('',{status:503})).mockResolvedValueOnce(completion('partial','length'));
 await expect(moderateLocal(engine,'hi',signal)).rejects.toThrow();
 await expect(moderateLocal(engine,'hi',signal)).rejects.toThrow();
 await expect(generateLocal(engine,[{role:'user',content:'hi'}],'system',signal)).rejects.toThrow();
 expect(fetcher).toHaveBeenCalledTimes(3);
});

test('rejects controversial, ambiguous or injected labels and requires response refusal label',()=>{
 expect(parseGuardDecision('Safety: Controversial\nCategories: Unethical Acts')).toBe(false);
 expect(parseGuardDecision('Safety: Safe\nCategories: PII')).toBe(false);
 expect(parseGuardDecision('Safety: Safe\nCategories: None\nRefusal: Yes',true)).toBe(true);
 expect(()=>parseGuardDecision('Safety: Safe\nCategories: None',true)).toThrow();
 expect(()=>parseGuardDecision('Safety: Safe\nCategories: None\nSafety: Unsafe')).toThrow();
});
