'use client';
import { apiPost, apiUpload, apiDelete, invalidateCache } from '@/lib/apiClient';
import { detailPathFor } from '@/lib/feedIdentity';
import type { ReplyAudience } from '@/lib/replyAudience';
import type { PostDraftStage } from './postDraftStage';

export type PostMediaInput = { file: File; type: 'image' | 'video'; altText?: string; stage?: PostDraftStage };
export type PostPublishInput = { ownerId: string; content: string; replyAudience: ReplyAudience; media: PostMediaInput[]; taggedUserIds: string[]; location: string };
export type PostJob = { id: string; ownerId: string; phase: 'uploading' | 'publishing' | 'failed' | 'cancelled' | 'completed'; progress: number; total: number; done: number; error?: string; href?: string; publishStarted: boolean };
type Saved = { id: string; url: string };
type Work = { input: PostPublishInput; uploaded: (Saved | undefined)[]; controller: AbortController | null };
let jobs: PostJob[] = [];
const work = new Map<string, Work>();
const listeners = new Set<() => void>();
export const subscribePostJobs = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const getPostJobs = () => jobs;
function emit() { listeners.forEach(fn => fn()); }
function patch(id: string, changes: Partial<PostJob>) { jobs = jobs.map(job => job.id === id ? { ...job, ...changes } : job); emit(); }
export function enqueuePost(input: PostPublishInput, token: string) {
  if (!token || !input.ownerId || (!input.content.trim() && !input.media.length)) throw new Error('Cannot publish an empty post.');
  if (jobs.filter(j => j.ownerId === input.ownerId && j.phase !== 'completed').length >= 3) throw new Error('Finish or discard your previous uploads first.');
  const id = typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : 'post-' + Date.now() + '-' + Math.random().toString(36).slice(2);
  jobs = [{ id, ownerId: input.ownerId, phase: 'uploading', progress: 0, total: input.media.length, done: 0, publishStarted: false }, ...jobs];
  work.set(id, { input, uploaded: new Array(input.media.length), controller: null });
  emit();
  void run(id, token);
  return id;
}
async function run(id: string, token: string) {
  const job = jobs.find(j => j.id === id);
  const entry = work.get(id);
  if (!job || !entry || entry.controller || !token) return;
  const controller = new AbortController();
  entry.controller = controller;
  const { input, uploaded } = entry;
  const bytes = input.media.reduce((sum, item) => sum + item.file.size, 0);
  const doneBytes = () => input.media.reduce((sum, item, index) => sum + (uploaded[index] ? item.file.size : 0), 0);
  const updateProgress = (extra = 0) => {
    const done = uploaded.filter(Boolean).length;
    // XHR can finish sending bytes before the server confirms a file.
    const percent = bytes ? Math.round((doneBytes() + extra) / bytes * 100) : 0;
    patch(id, { done, progress: done === input.media.length ? 100 : Math.min(99, percent) });
  };
  try {
    patch(id, { phase: job.publishStarted ? 'publishing' : 'uploading', error: undefined });
    if (!job.publishStarted) updateProgress();
    for (let index = 0; index < input.media.length; index++) {
      if (controller.signal.aborted) throw new Error('Cancelled');
      if (uploaded[index]) continue;
      const item = input.media[index];
      let saved = item.stage ? await item.stage.finalizeAfterSubmit(controller.signal) : null;
      if (!saved) {
        if (controller.signal.aborted) throw new Error('Cancelled');
        const form = new FormData();
        form.append('file', item.file);
        form.append('category', item.type === 'image' ? 'post-image' : 'post-video');
        saved = await apiUpload<Saved>('/api/upload', form, token, 'POST', percent => {
          if (!controller.signal.aborted) updateProgress(item.file.size * percent / 100);
        }, controller.signal);
      }
      if (!saved.id || !saved.url) throw new Error('Upload response did not contain a media reference.');
      uploaded[index] = saved;
      updateProgress();
    }
    if (controller.signal.aborted) throw new Error('Cancelled');
    const fileIds = uploaded.map(item => item!.id);
    const urls = uploaded.map(item => item!.url);
    const photos = input.media.flatMap((item, index) => item.type === 'image' ? [{ item, index }] : []);
    // Once the request is sent, cancellation is unsafe: the server might have
    // committed it. Reuse the same durable key on every retry.
    patch(id, { phase: 'publishing', progress: 100, publishStarted: true });
    const result = await apiPost<{ id: string; type: string }>('/api/feed', {
      clientPublishId: id, content: input.content, replyAudience: input.replyAudience,
      media: { fileIds, urls },
      ...(photos.length ? { attachmentMetadata: {
        descriptions: photos.filter(({ item }) => item.altText?.trim()).map(({ item, index }) => ({ fileId: fileIds[index], altText: item.altText!.trim() })),
        taggedUserIds: input.taggedUserIds, location: input.location,
      } } : {}),
    }, token, undefined, { noRetry: true });
    if (!result.id || !['post', 'reel'].includes(result.type)) throw new Error('Publication could not be confirmed. Retry to check the same post.');
    patch(id, { phase: 'completed', progress: 100, href: detailPathFor(result) });
    work.delete(id);
    invalidateCache();
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('vanta-post-published'));
  } catch (error) {
    patch(id, { phase: controller.signal.aborted ? 'cancelled' : 'failed', error: controller.signal.aborted ? undefined : error instanceof Error ? error.message : 'Upload failed.' });
  } finally { entry.controller = null; }
}
export function retryPost(id: string, ownerId: string, token: string) {
  const job = jobs.find(j => j.id === id && j.ownerId === ownerId);
  if (job && ['failed', 'cancelled'].includes(job.phase)) void run(id, token);
}
export function cancelPost(id: string, ownerId: string) {
  const job = jobs.find(j => j.id === id && j.ownerId === ownerId);
  if (job?.phase === 'uploading' && !job.publishStarted) work.get(id)?.controller?.abort();
}
export function dismissPost(id: string, ownerId: string, token: string) {
  const job = jobs.find(j => j.id === id && j.ownerId === ownerId);
  if (!job || ['uploading', 'publishing'].includes(job.phase) || work.get(id)?.controller) return;
  // Never delete possibly linked media after an uncertain publish.
  if (!job.publishStarted) {
    work.get(id)?.uploaded.forEach(item => { if (item) void apiDelete('/api/upload/files/' + item.id, token).catch(() => undefined); });
    work.get(id)?.input.media.forEach(item => { if (item.stage) void item.stage.discard(); });
  }
  work.delete(id);
  jobs = jobs.filter(j => j.id !== id); emit();
}
