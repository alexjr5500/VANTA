import {liveConfig,validStart,decodeLivePCM,LiveInputBudget,liveSession,liveWav} from '../ai/v-ai-live';
jest.mock('../prisma',()=>({prisma:{}}));
test('explicit consent and whitelisted voice only',()=>{
 expect(validStart({confirmed:true,voice:'marin'})).toBe(true);expect(validStart({confirmed:false,voice:'marin'})).toBe(false);expect(validStart({confirmed:true,voice:'other'})).toBe(false);expect(validStart({confirmed:true,voice:'cedar',model:'injected'})).toBe(false);
});
test('reject malformed, oversized and odd byte PCM; cap sustained input',()=>{
 expect(decodeLivePCM(Buffer.alloc(2400).toString('base64'))?.length).toBe(2400);expect(decodeLivePCM('AA==')).toBeNull();expect(decodeLivePCM(Buffer.alloc(4802).toString('base64'))).toBeNull();const b=new LiveInputBudget(0);for(let i=0;i<20;i++)expect(b.take(4800,0)).toBe(true);expect(b.take(4800,0)).toBe(false);expect(b.take(4800,100)).toBe(true);
});
test('provider VAD cannot respond before moderation; no tools',()=>{
 const s=liveSession('cedar','gpt-transcribe');expect(s.audio.input.turn_detection).toMatchObject({create_response:false,interrupt_response:true});expect(s.tools).toEqual([]);expect(s.max_output_tokens).toBe(384);expect(s.audio.output.voice).toBe('cedar');
 const w=liveWav(Buffer.alloc(2400));expect(w.readUInt32LE(24)).toBe(24000);expect(w.readUInt32LE(40)).toBe(2400);
});
test('live flag defaults closed and requires bounded estimated reservation',()=>{
 const old={...process.env};try{Object.assign(process.env,{VAI_INFERENCE_ENABLED:'true',OPENAI_API_KEY:'test',VAI_OPENAI_MODEL:'chat',VAI_DAILY_REQUEST_CAP:'25',VAI_DAILY_BUDGET_MICROS:'1000000',VAI_MAX_INPUT_USD_PER_MILLION:'2',VAI_MAX_OUTPUT_USD_PER_MILLION:'10',VAI_LIVE_ENABLED:'false',VAI_LIVE_MODEL:'gpt-realtime-2.1-mini',VAI_LIVE_TRANSCRIPTION_MODEL:'gpt-transcribe',VAI_LIVE_RESERVATION_MICROS:'300000'});expect(liveConfig()).toBeNull();process.env.VAI_LIVE_ENABLED='true';expect(liveConfig()?.reserve).toBe(300000);process.env.VAI_LIVE_RESERVATION_MICROS='1000001';expect(liveConfig()).toBeNull();}finally{process.env=old;}
});
