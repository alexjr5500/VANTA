import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { apiGet } from './apiClient';
import { exportWatermarkedVideo, saveBlobToDevice } from './videoWatermark';
import { bindDownloads, cancelDownload, currentJob, downloadPostVideo, retryDownload } from './postVideoDownload';

vi.mock('./apiClient', () => ({ apiGet: vi.fn() }));
vi.mock('./videoWatermark', () => ({
  supportsWatermarkExport: () => true, exportWatermarkedVideo: vi.fn(),
  watermarkFileName: () => 'vanta.mp4', saveBlobToDevice: vi.fn(),
}));
const item = { id: 'video-one', type:'reel', media:'https://example.test/source.mp4' };
const toast = { success: vi.fn(), error: vi.fn() };
beforeEach(() => { bindDownloads('viewer','session'); });
afterEach(() => { bindDownloads('',''); vi.resetAllMocks(); vi.unstubAllGlobals(); });

it('never attempts a local export when the server declines', async () => {
  vi.mocked(apiGet).mockRejectedValueOnce(new Error('Downloads disabled'));
  await downloadPostVideo(item,toast);
  expect(currentJob()?.state).toBe('failed');
  expect(exportWatermarkedVideo).not.toHaveBeenCalled();
  expect(saveBlobToDevice).not.toHaveBeenCalled();
});
it('cancels during authorization and checks permission again on retry', async () => {
  vi.mocked(apiGet).mockImplementationOnce((_path,_token,options) => new Promise((_,reject) => {
    options?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
  })).mockRejectedValueOnce(new Error('Unavailable'));
  const task = downloadPostVideo(item,toast);
  cancelDownload();
  await task;
  expect(currentJob()?.state).toBe('cancelled');
  retryDownload();
  await vi.waitFor(() => expect(currentJob()?.state).toBe('failed'));
  expect(apiGet).toHaveBeenCalledTimes(2);
  expect(vi.mocked(apiGet).mock.calls[0][0]).toBe('/api/reels/downloads/reel/one');
});
it('uses prepared media and waits for the Android save acknowledgement', async () => {
  vi.mocked(apiGet).mockResolvedValueOnce({prepared:'https://example.test/branded.mp4',handle:'a'});
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('fixture', {headers:{'content-type':'video/mp4'}})));
  vi.mocked(saveBlobToDevice).mockResolvedValueOnce('native');
  await downloadPostVideo(item,toast);
  expect(exportWatermarkedVideo).not.toHaveBeenCalled();
  expect(currentJob()?.state).toBe('saved');
  expect(saveBlobToDevice).toHaveBeenCalledOnce();
});
