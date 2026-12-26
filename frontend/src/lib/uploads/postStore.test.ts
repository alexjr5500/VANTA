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
  it('resumes a seven-file post from the first unconfirmed file', async () => {
    const media = Array.from({ length: 7 }, (_, i) => ({
      type: 'image' as const, file: new File(['data'], i + '.jpg', { type: 'image/jpeg' }),
    }));
    const attempts: string[] = [];
    vi.mocked(apiUpload).mockImplementation(async (_url, form, _token, _method, progress) => {
      const name = (form.get('file') as File).name;
      attempts.push(name);
      progress?.(100);
      expect(getPostJobs()[0].progress).toBeLessThan(100);
      if (attempts.length === 2) throw new Error('Network error during upload');
      return { id: name, url: '/uploads/' + name };
    });
    vi.mocked(apiPost).mockResolvedValueOnce({ id: 'p7', type: 'post' });
    const id = enqueuePost({ ...input, media }, 'token');
    await vi.waitFor(() => expect(getPostJobs()[0]).toMatchObject({ phase: 'failed', done: 1, total: 7 }));
    expect(apiPost).not.toHaveBeenCalled();
    retryPost(id, 'owner', 'token');
    await vi.waitFor(() => expect(getPostJobs()[0]).toMatchObject({ phase: 'completed', progress: 100, done: 7 }));
    expect(attempts).toEqual(['0.jpg', '1.jpg', '1.jpg', '2.jpg', '3.jpg', '4.jpg', '5.jpg', '6.jpg']);
    expect(apiPost).toHaveBeenCalledTimes(1);
    expect(vi.mocked(apiPost).mock.calls[0][1]).toMatchObject({
      clientPublishId: id, media: { fileIds: media.map(item => item.file.name) },
    });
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
