import { automaticTitle, ownedConversation, validateTranscript, historyEnabled } from '../ai/v-ai-history';
jest.mock('../prisma',()=>({prisma:{}}));
const msg = {role:'user',content:'My first chat',status:'complete'};
test('history is opt-in by deployment flag',()=>{
 const previous=process.env.VAI_HISTORY_ENABLED;
 try {delete process.env.VAI_HISTORY_ENABLED;expect(historyEnabled()).toBe(false);process.env.VAI_HISTORY_ENABLED='true';expect(historyEnabled()).toBe(true);}
 finally {if(previous===undefined)delete process.env.VAI_HISTORY_ENABLED;else process.env.VAI_HISTORY_ENABLED=previous;}
});
test('owner and expiry are always part of lookup',()=>{
 expect(ownedConversation('owner','chat')).toEqual({userId:'owner',id:'chat',expiresAt:{gt:expect.any(Date)}});
});
test('transcripts are bounded and strip untrusted fields',()=>{
 expect(validateTranscript([{...msg,userId:'other'}])).toEqual([msg]);
 expect(validateTranscript([{...msg,role:'system'}])).toBeNull();
 expect(validateTranscript([{...msg,status:'interrupted'}])).toBeNull();
 expect(validateTranscript([{...msg,content:'x'.repeat(20001)}])).toBeNull();
 expect(validateTranscript(Array(33).fill(msg))).toBeNull();
 expect(validateTranscript(Array(4).fill({...msg,content:'x'.repeat(17000)}))).toBeNull();
});
test('titles are derived locally without provider cost',()=>{expect(automaticTitle([{...msg,content:'  First\n  message  '} as any])).toBe('First message');});
