import { beforeEach, describe, expect, it, vi } from 'vitest';
import { forwardPosts, ForwardError } from './messageShare';
import { apiPost, apiUpload } from './apiClient';

vi.mock('./apiClient', () => ({ apiGet: vi.fn(), apiPost: vi.fn(), apiUpload: vi.fn(), apiDelete: vi.fn() }));
vi.mock('./storyApi', () => ({ publishTextStory: vi.fn(), publishMediaStory: vi.fn() }));
vi.mock('./storyEvents', () => ({ notifyStoryFeedChanged: vi.fn() }));
const textPost={id:'one',conversationId:'source',source:'News',content:'Original caption',type:'TEXT',media:[]};
describe('in-app forwarding', () => {
  beforeEach(() => { vi.resetAllMocks(); vi.unstubAllGlobals(); });
  it('preflights permissions then invokes the authenticated send endpoint using source IDs', async () => {
    vi.mocked(apiPost).mockResolvedValueOnce({posts:[textPost]}).mockResolvedValueOnce({data:{id:'sent'}});
    await expect(forwardPosts('token',['one'],'destination',new AbortController().signal,()=>{})).resolves.toBe(1);
    expect(apiPost).toHaveBeenNthCalledWith(1,'/api/messages/share/prepare',{messageIds:['one'],purpose:'forward',destinationId:'destination'},'token');
    expect(apiPost).toHaveBeenNthCalledWith(2,'/api/messages/share/send',{destinationId:'destination',messageId:'one',fileIds:[]},'token',undefined,{noRetry:true});
    expect(apiUpload).not.toHaveBeenCalled();
  });
  it('copies media bytes through scoped upload and sends only the new uploaded-file ID', async () => {
    const item={...textPost,type:'IMAGE',media:[{id:'asset',name:'photo.jpg',mimeType:'image/jpeg',type:'IMAGE',size:3}]};
    vi.mocked(apiPost).mockResolvedValueOnce({posts:[item]}).mockResolvedValueOnce({});
    const fetcher=vi.fn().mockResolvedValue(new Response(new Uint8Array([1,2,3])));
    vi.stubGlobal('fetch',fetcher);
    vi.mocked(apiUpload).mockResolvedValue({fileId:'new-file'});
    await forwardPosts('token',['one'],'destination',new AbortController().signal,()=>{});
    expect(fetcher.mock.calls[0][0]).toContain('/api/messages/share/media/one/asset?purpose=forward');
    const form=vi.mocked(apiUpload).mock.calls[0][1];
    expect(form.get('conversationId')).toBe('destination');
    expect((form.get('file') as File).size).toBe(3);
    expect(apiPost).toHaveBeenLastCalledWith('/api/messages/share/send',{destinationId:'destination',messageId:'one',fileIds:['new-file']},'token',undefined,{noRetry:true});
  });
  it('reports confirmed progress and stops on the first failure without retrying a send', async () => {
    vi.mocked(apiPost).mockResolvedValueOnce({posts:[textPost,{...textPost,id:'two'}]}).mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('Network failed'));
    const promise=forwardPosts('token',['one','two'],'destination',new AbortController().signal,()=>{});
    await expect(promise).rejects.toMatchObject({name:'Error',completed:1});
    expect(apiPost).toHaveBeenCalledTimes(3);
    expect(ForwardError).toBeDefined();
  });
});
