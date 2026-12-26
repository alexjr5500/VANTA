import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiGet, apiPost, apiUpload } from '@/lib/apiClient';
import { canStagePostFile, PostDraftStage, PRIVATE_POST_STAGING } from './postDraftStage';

vi.mock('@/lib/apiClient', () => ({ apiGet: vi.fn(), apiPost: vi.fn(), apiUpload: vi.fn() }));
const token = 'x.' + btoa(JSON.stringify({userId:'owner',sessionId:'one',type:'access'})).replace(/=/g,'') + '.x';
const status = (receivedIndexes:number[]) => ({status:'ACTIVE',receivedIndexes,totalChunks:2,chunkSize:5*1024*1024,expiresAt:new Date(Date.now()+60000).toISOString()});
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('navigator',{onLine:true});
});
describe('private post stage', () => {
  it('honors the explicit feature flag, file size and MIME type', () => {
    const file = new File([new Uint8Array(8)], 'fixture.jpg', {type:'image/jpeg'});
    expect(PRIVATE_POST_STAGING).toBe(process.env.NEXT_PUBLIC_PRIVATE_POST_STAGING_ENABLED === 'true');
    expect(canStagePostFile(file, 'image')).toBe(PRIVATE_POST_STAGING);
    expect(canStagePostFile(file, 'video')).toBe(false);
  });
  it('rejects an account/session change without falling back to ordinary upload', async () => {
    const file = new File([new Uint8Array(8)], 'fixture.jpg', {type:'image/jpeg'});
    let access = token;
    const stage = new PostDraftStage(file, 'image', token, () => access);
    access = 'x.' + btoa(JSON.stringify({userId:'other',sessionId:'two',type:'access'})).replace(/=/g,'') + '.x';
    await expect(stage.finalizeAfterSubmit(new AbortController().signal)).rejects.toThrow('Draft session changed');
    expect(apiGet).not.toHaveBeenCalled();
    expect(apiPost).not.toHaveBeenCalled();
    expect(apiUpload).not.toHaveBeenCalled();
  });
  it('hard stops if the active session changes during preparation', async () => {
    const file = new File([new Uint8Array(8)], 'fixture.jpg', {type:'image/jpeg'});
    let access = token;
    const stage = new PostDraftStage(file, 'image', token, () => access);
    vi.mocked(apiPost).mockResolvedValue({sessionId:'owned-session'} as any);
    vi.mocked(apiGet).mockImplementation(async () => { access = ''; throw new Error('Network interrupted'); });
    await expect(stage.finalizeAfterSubmit(new AbortController().signal)).rejects.toThrow('Draft session changed');
    expect(apiUpload).not.toHaveBeenCalled();
    expect(vi.mocked(apiPost).mock.calls.map(([path])=>path)).toEqual(['/api/upload/chunk/init']);
  });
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
