import {describe,it,expect,vi,afterEach} from 'vitest';
import {imagePromptFromMessage,requestVAiImage} from './vAiImage';
afterEach(()=>vi.unstubAllGlobals());
describe('V-Ai free image commands',()=>{
 it('recognizes clear generation requests without misrouting ordinary questions',()=>{
   expect(imagePromptFromMessage('Generate an image of a cat')).toBe('a cat');
   expect(imagePromptFromMessage('Please draw a picture of a garden')).toBe('a garden');
   expect(imagePromptFromMessage('How do I generate an image?')).toBeUndefined();
   expect(imagePromptFromMessage('Create a caption')).toBeUndefined();
 });
 it('requests only the authenticated image endpoint and accepts bounded PNG data',async()=>{
   const fetcher=vi.fn().mockResolvedValue(new Response(new Uint8Array([1,2,3]),{headers:{'Content-Type':'image/png'}}));
   vi.stubGlobal('fetch',fetcher);
   const result=await requestVAiImage('https://example.test',{Authorization:'Bearer test'},'garden',new AbortController().signal);
   expect(result.type).toBe('image/png');expect(result.size).toBe(3);
   expect(fetcher.mock.calls[0][0]).toBe('https://example.test/api/creator/v-ai/images');
 });
});
