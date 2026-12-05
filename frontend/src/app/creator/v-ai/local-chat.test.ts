import { afterEach, describe, expect, it, vi } from 'vitest';
import { basicQuestions, fixtures, localChatAvailable, localReply } from './local-chat';

afterEach(()=>vi.unstubAllGlobals());

describe('local V-Ai transport (mocked bridge, not model execution)',()=>{
  it('answers Basic without an inference bridge',async()=>{
    expect(await localReply('basic',basicQuestions[0],new AbortController().signal)).toContain('VANTA');
  });
  it('fails closed for absent bridge or non-fixture input',async()=>{
    vi.stubGlobal('window',{});
    expect(localChatAvailable()).toBe(false);
    await expect(localReply('lite',fixtures[0],new AbortController().signal)).rejects.toThrow('No cloud fallback');
    await expect(localReply('lite','Unapproved prompt',new AbortController().signal)).rejects.toThrow('synthetic');
  });
  it('transmits only fixture IDs, not text or credentials',async()=>{
    const channel:{onmessage:((e:{data:string})=>void)|null;postMessage:(raw:string)=>void}={
      onmessage:null,
      postMessage(raw){
        const data=JSON.parse(raw);
        expect(Object.keys(data).sort()).toEqual(['action','fixture','id','model']);
        expect(data.fixture).toBe(1);
        expect(data.model).toBe('lite');
        channel.onmessage?.({data:JSON.stringify({id:data.id,text:'Paris'})});
      },
    };
    vi.stubGlobal('window',{VantaVAiChat:channel});
    expect(await localReply('lite',fixtures[1],new AbortController().signal)).toBe('Paris');
    expect(channel.onmessage).toBeNull();
  });
  it('cancels native work and rejects without cloud fallback',async()=>{
    const sent:string[]=[];
    const channel={onmessage:null,postMessage:(raw:string)=>sent.push(raw)};
    vi.stubGlobal('window',{VantaVAiChat:channel});
    const controller=new AbortController();
    const pending=localReply('lite',fixtures[0],controller.signal);
    const rejected=expect(pending).rejects.toThrow('stopped');
    controller.abort();
    await rejected;
    expect(JSON.parse(sent[1]).action).toBe('cancel');
    expect(channel.onmessage).toBeNull();
  });
});
