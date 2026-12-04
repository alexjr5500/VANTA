import {describe,it,expect} from 'vitest';
import {chatListPath,canGenerate,type StoredMessage} from './vAiHistory';
describe('V-Ai saved conversation helpers',()=>{
 it('encodes search and archive selection without interpolating a path',()=>{expect(chatListPath('x&archived=true',false)).toBe('/conversations?q=x%26archived%3Dtrue&archived=false');});
 it('excludes interrupted output from context and rejects oversized turns',()=>{
   const user:StoredMessage={role:'user',content:'hello',status:'complete'};
   expect(canGenerate([user,{role:'assistant',content:'partial',status:'interrupted'}])).toBe(true);
   expect(canGenerate([{...user,content:'x'.repeat(20001)}])).toBe(false);
   expect(canGenerate([])).toBe(false);
 });
});
