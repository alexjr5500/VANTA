import { apiGet } from '@/lib/apiClient';
import { cleanId, detailPathFor, isVideoItem } from '@/lib/feedIdentity';
import { remember } from '@/lib/mediaLibrary';
import { resolveMediaUrl } from '@/lib/mediaUrl';
import { exportWatermarkedVideo, saveBlobToDevice, supportsWatermarkExport, watermarkFileName } from '@/lib/videoWatermark';

type Item = Record<string, any>;
const VIDEO_EXT = /\.(mp4|webm|mov|m4v|ogg)(\?|$)/i;

// First video URL of a feed post (attachments first, then the single media field). Null when the post has no video.
export function postVideoSource(item: Item | undefined): string | null {
  if (!item) return null;
  const attachments = Array.isArray(item.attachments) ? item.attachments : [];
  for (const a of attachments) {
    const url = String(a?.url || a?.src || '');
    if (url && (/video/i.test(String(a?.type || a?.mimeType || '')) || VIDEO_EXT.test(url))) return resolveMediaUrl(url);
  }
  const single = String(item.videoUrl || item.media || item.mediaUrl || item.playbackUrl || '');
  if (single && (item.type === 'video' || item.type === 'reel' || item.videoUrl || VIDEO_EXT.test(single))) return resolveMediaUrl(single);
  return null;
}

// True when a Save video action should be offered for this post in this browser/webview.
export function canDownloadPostVideo(item: Item | undefined): boolean {
  return postVideoSource(item) !== null;
}

type Toast = { success: (title: string, body?: string) => void; error: (title: string, body?: string) => void };

type Job = { path: string; state: 'working' | 'failed' | 'cancelled' | 'saved' | 'started'; progress: number; message?: string };
let session = { id: '', token: '' };
let controller: AbortController | undefined;
let job: Job | null = null;
let retry: (() => void) | undefined;
const listeners = new Set<() => void>();
function publish(next: Job | null) { job = next; listeners.forEach(fn => fn()); }
export const subscribeJob = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const currentJob = () => job;
export function bindDownloads(id: string, token: string) {
  if (session.id !== id) { controller?.abort(); controller = undefined; retry = undefined; publish(null); }
  session = { id, token };
}
export function cancelDownload() { controller?.abort(); }
export function retryDownload() { retry?.(); }
export function dismissDownload() { if (job?.state !== 'working') { retry = undefined; publish(null); } }

async function fetchCopy(url: string, abort: AbortSignal, progress: (p: number) => void) {
  const timeout = new AbortController();
  const cancel = () => timeout.abort();
  abort.addEventListener('abort', cancel);
  let timer = setTimeout(cancel, 30000);
  try {
    const response = await fetch(url, { signal: timeout.signal, credentials: 'omit' });
    if (!response.ok || !response.headers.get('content-type')?.startsWith('video/') || !response.body) throw new Error('Export unavailable');
    const length = Number(response.headers.get('content-length'));
    const reader = response.body.getReader();
    const chunks: BlobPart[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      clearTimeout(timer);
      timer = setTimeout(cancel, 30000);
      size += value.byteLength;
      if (size > 350 * 1024 * 1024) { await reader.cancel(); throw new Error('Video too large'); }
      chunks.push(value);
      progress(length ? Math.min(.99, size / length) : .05);
    }
    if (!size) throw new Error('Empty video');
    return new Blob(chunks, { type: 'video/mp4' });
  } finally { clearTimeout(timer); abort.removeEventListener('abort', cancel); }
}

export async function downloadPostVideo(item: Item, toast: Toast, onProgress?: (fraction: number | null) => void) {
  if (!session.id || !session.token) { toast.error('Sign in to download'); return onProgress?.(null); }
  if (job?.state === 'working') { toast.error('A video is already downloading'); return onProgress?.(null); }
  const path = detailPathFor(item);
  const task = new AbortController();
  controller = task;
  const { signal } = task;
  const account = session.id;
  retry = () => void downloadPostVideo(item, toast);
  const progress = (p: number) => {
    if (controller !== task || signal.aborted) return;
    publish({ path, state: 'working', progress: p });
    onProgress?.(p);
  };
  progress(0);
  try {
    const endpoint = '/api/reels/downloads/' + (isVideoItem(item) ? 'reel/' : 'post/') + encodeURIComponent(cleanId(item));
    const approval = new AbortController();
    const cancelApproval = () => approval.abort();
    signal.addEventListener('abort', cancelApproval, { once: true });
    const timeout = setTimeout(cancelApproval, 20000);
    const { prepared, source, handle } = await apiGet<{prepared?: string; source: string; handle: string}>(
      endpoint, session.token, { skipCache: true, signal: approval.signal })
      .catch(error => {
        if (approval.signal.aborted && !signal.aborted) throw new Error('Download approval timed out');
        throw error;
      }).finally(() => { clearTimeout(timeout); signal.removeEventListener('abort',cancelApproval); });
    signal.throwIfAborted();
    let blob: Blob | undefined;
    if (prepared) {
      try { blob = await fetchCopy(prepared, signal, progress); }
      catch { signal.throwIfAborted(); }
    }
    if (!blob) {
      if (!supportsWatermarkExport()) throw new Error('This device cannot prepare the video');
      blob = (await exportWatermarkedVideo({ url: resolveMediaUrl(source), handle, signal, onProgress: progress })).blob;
    }
    signal.throwIfAborted();
    progress(1);
    const destination = await saveBlobToDevice(blob, watermarkFileName(handle, cleanId(item), blob.type));
    if (controller !== task) return;
    remember(account, 'downloads', path);
    publish({ path, state: destination === 'native' ? 'saved' : 'started', progress: 1 });
    retry = undefined;
  } catch (error) {
    if (controller === task) publish({ path, state: signal.aborted ? 'cancelled' : 'failed', progress: 0,
      message: signal.aborted ? 'Cancelled' : error instanceof Error ? error.message : 'Download failed' });
  } finally { if (controller === task) { controller = undefined; onProgress?.(null); } }
}
