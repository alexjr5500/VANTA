import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiGet, apiPost, apiUpload } from '@/lib/apiClient';
import { PostDraftStage } from './postDraftStage';

vi.mock('@/lib/apiClient', () => ({ apiGet: vi.fn(), apiPost: vi.fn(), apiUpload: vi.fn() }));
const token = 'x.' + btoa(JSON.stringify({userId:'owner',sessionId:'one',type:'access'})).replace(/=/g,'') + '.x';
const status = (receivedIndexes:number[]) => ({status:'ACTIVE',receivedIndexes,totalChunks:2,chunkSize:5*1024*1024,expiresAt:new Date(Date.now()+60000).toISOString()});
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('navigator',{onLine:true});
});
describe('private post stage', () => {
  it('resumes missing chunks and never completes during composition', async () => {
    const file = new File([new Uint8Array(5*1024*1024+1)],'draft.mp4',{type:'video/mp4'});
    vi.mocked(apiPost).mockImplementation(async path => {
      if(path.endsWith('/init')) return {sessionId:'owned-session'} as any;
      if(path.endsWith('/complete')) return {id:'file1',url:'https://example.invalid/file1'} as any;
      return {} as any;
    });
    vi.mocked(apiGet).mockResolvedValueOnce(status([0])).mockResolvedValueOnce(status([0,1]));
    vi.mocked(apiUpload).mockResolvedValue({} as any);
    const stage = new PostDraftStage(file,'video',token,()=>token);
    await stage.prepare();
    expect(stage.ready).toBe(true);
    expect(apiUpload).toHaveBeenCalledTimes(1);
    expect((vi.mocked(apiUpload).mock.calls[0][1] as FormData).get('index')).toBe('1');
    expect(vi.mocked(apiPost).mock.calls.some(([path])=>path.endsWith('/complete'))).toBe(false);
    expect(await stage.finalizeAfterSubmit(new AbortController().signal)).toEqual({id:'file1',url:'https://example.invalid/file1'});
    expect(apiPost).toHaveBeenCalledWith('/api/upload/chunk/complete',{sessionId:'owned-session'},token,undefined,{noRetry:true});
  });
  it('retries the same completion without a second init after ambiguous result', async () => {
    const file = new File([new Uint8Array(5*1024*1024+1)],'draft.mp4',{type:'video/mp4'});
    let completes=0;
    vi.mocked(apiPost).mockImplementation(async path => {
      if(path.endsWith('/init')) return {sessionId:'owned-session'} as any;
      if(++completes===1) throw new Error('lost confirmation');
      return {id:'file1',url:'https://example.invalid/file1'} as any;
    });
    vi.mocked(apiGet).mockResolvedValue(status([0,1]));
    const stage = new PostDraftStage(file,'video',token,()=>token);
    await expect(stage.finalizeAfterSubmit(new AbortController().signal)).rejects.toThrow('lost confirmation');
    await stage.finalizeAfterSubmit(new AbortController().signal);
    expect(vi.mocked(apiPost).mock.calls.filter(([path])=>path.endsWith('/init'))).toHaveLength(1);
    expect(vi.mocked(apiPost).mock.calls.filter(([path])=>path.endsWith('/complete')).map(([,body])=>body)).toEqual([{sessionId:'owned-session'},{sessionId:'owned-session'}]);
  });
});
