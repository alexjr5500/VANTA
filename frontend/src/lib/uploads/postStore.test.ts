// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('@/lib/apiClient', () => ({ apiPost: vi.fn(), apiUpload: vi.fn(), apiDelete: vi.fn(), invalidateCache: vi.fn() }));
import { apiPost, apiUpload } from '@/lib/apiClient';
import { enqueuePost, getPostJobs, retryPost, dismissPost } from './postStore';

const input = { ownerId: 'owner', content: 'Hello VANTA', replyAudience: 'EVERYONE' as const, media: [], taggedUserIds: [], location: '' };
describe('background post queue', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    for (const job of getPostJobs()) dismissPost(job.id, job.ownerId, 'token');
  });
  it('keeps the same key on an uncertain publication response', async () => {
    vi.mocked(apiPost).mockRejectedValueOnce(new Error('Network disconnected')).mockResolvedValueOnce({ id: 'p1', type: 'post' });
    const id = enqueuePost(input, 'token');
    await vi.waitFor(() => expect(getPostJobs().find(job => job.id === id)?.phase).toBe('failed'));
    retryPost(id, 'other-owner', 'token');
    expect(apiPost).toHaveBeenCalledTimes(1);
    retryPost(id, 'owner', 'token');
    await vi.waitFor(() => expect(getPostJobs().find(job => job.id === id)?.phase).toBe('completed'));
    expect(vi.mocked(apiPost).mock.calls.map(call => (call[1] as { clientPublishId: string }).clientPublishId)).toEqual([id, id]);
    expect(getPostJobs().find(job => job.id === id)?.href).toBe('/post/p1');
    expect(apiUpload).not.toHaveBeenCalled();
  });
});
