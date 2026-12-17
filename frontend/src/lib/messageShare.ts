import { API_BASE_URL, authHeaders } from './api';
import { apiGet, apiPost, apiUpload, apiDelete } from './apiClient';
import { publishMediaStory, publishTextStory } from './storyApi';
import { notifyStoryFeedChanged } from './storyEvents';

export type SharePurpose = 'forward' | 'story' | 'ai';
export type SavedKind = 'BOOKMARK' | 'SAVED';
export type ShareFile = { id: string; name: string; type: string; mimeType: string; size: number };
export type SharePost = { id: string; conversationId: string; source: string; content: string; type: string; media: ShareFile[] };
export type ShareDestination = { id: string; type: string; name: string; username?: string; avatar?: string };
export type DestinationPage = { items: ShareDestination[]; nextCursor: string | null };
export type SavedPost = { messageId: string; conversationId: string; source: string; content: string; attachmentCount: number; createdAt: string };
export type SavedPage = { items: SavedPost[]; nextCursor: string | null };

export async function prepareShare(token: string, messageIds: string[], purpose: SharePurpose, destinationId?: string) {
  return (await apiPost<{ posts: SharePost[] }>('/api/messages/share/prepare', { messageIds, purpose, destinationId }, token)).posts;
}
export function findShareDestinations(token: string, q: string, type: string, cursor?: string, signal?: AbortSignal) {
  const params = new URLSearchParams({ q, type });
  if (cursor) params.set('cursor', cursor);
  return apiGet<DestinationPage>('/api/messages/share/destinations?' + params, token, { skipCache: true, signal });
}
export function savePostCollection(token: string, messageIds: string[], kind: SavedKind) {
  return apiPost<{ saved: boolean }>('/api/messages/share/collection', { messageIds, kind }, token);
}
export function listPostCollection(token: string, kind: SavedKind, cursor?: string, signal?: AbortSignal) {
  const params = new URLSearchParams({ kind });
  if (cursor) params.set('cursor', cursor);
  return apiGet<SavedPage>('/api/messages/share/collection?' + params, token, { skipCache: true, signal });
}
export function removePostCollection(token: string, messageId: string, kind: SavedKind) {
  return apiDelete('/api/messages/share/collection/' + encodeURIComponent(messageId) + '?kind=' + kind, token);
}

const MAX_SHARE_BYTES = 50 * 1024 * 1024;
// Fetch only a server-validated attachment from the authorized media relay.
// Do not fetch or forward arbitrary attachment URLs from message content.
async function copyMedia(token: string, post: SharePost, file: ShareFile, purpose: 'forward' | 'story', signal: AbortSignal): Promise<File> {
  const url = API_BASE_URL + '/api/messages/share/media/' + encodeURIComponent(post.id) + '/' + encodeURIComponent(file.id) + '?purpose=' + purpose;
  const res = await fetch(url, { headers: authHeaders(token), signal, cache: 'no-store', redirect: 'error', credentials: 'include' });
  if (!res.ok || !res.body) throw new Error('The original attachment is unavailable');
  const reader = res.body.getReader();
  const chunks: ArrayBuffer[] = [];
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_SHARE_BYTES) throw new Error('The attachment exceeds the forwarding size limit');
      const chunk = new ArrayBuffer(value.byteLength);
      new Uint8Array(chunk).set(value);
      chunks.push(chunk);
    }
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
  if (!bytes) throw new Error('The original attachment is empty');
  return new File(chunks, file.name || 'attachment', { type: file.mimeType || 'application/octet-stream' });
}

export class ForwardError extends Error {
  constructor(message: string, public readonly completed: number) { super(message); }
}

/** Copy uploads through the normal conversation-bound upload endpoint and
 * commit each original through the authenticated forwarding API. */
export async function forwardPosts(token: string, ids: string[], destinationId: string, signal: AbortSignal, onProgress: (message: string) => void) {
  const posts = await prepareShare(token, ids, 'forward', destinationId);
  let completed = 0;
  try {
    for (const post of posts) {
      if (signal.aborted) throw new Error('Forwarding cancelled');
      const fileIds: string[] = [];
      for (let index = 0; index < post.media.length; index++) {
        onProgress('Copying attachment ' + (index + 1) + ' of ' + post.media.length + ' · post ' + (completed + 1) + ' of ' + posts.length);
        const file = await copyMedia(token, post, post.media[index], 'forward', signal);
        const form = new FormData();
        form.append('file', file);
        form.append('conversationId', destinationId);
        const upload = await apiUpload<{ fileId?: string; id?: string }>('/api/upload/message', form, token, 'POST', percent => onProgress('Uploading attachment ' + (index + 1) + ' · ' + percent + '%'), signal);
        const fileId = upload.fileId || upload.id;
        if (!fileId) throw new Error('The upload did not return an attachment');
        fileIds.push(fileId);
      }
      if (signal.aborted) throw new Error('Forwarding cancelled');
      onProgress('Sending post ' + (completed + 1) + ' of ' + posts.length);
      await apiPost('/api/messages/share/send', { destinationId, messageId: post.id, fileIds }, token, undefined, { noRetry: true });
      completed++;
    }
  } catch (error) {
    throw new ForwardError(error instanceof Error ? error.message : 'Could not forward posts', completed);
  }
  return completed;
}

/** Revalidate the public source at publish time; never reuse private storage URLs. */
export async function repostStory(token: string, messageId: string, caption: string, signal: AbortSignal, onProgress: (message: string) => void) {
  const [post] = await prepareShare(token, [messageId], 'story');
  if (signal.aborted) throw new Error('Cancelled');
  if (post.media.length) {
    const file = await copyMedia(token, post, post.media[0], 'story', signal);
    const form = new FormData();
    form.append('file', file);
    form.append('category', 'story');
    const uploaded = await apiUpload<{ id: string }>('/api/upload', form, token, 'POST', percent => onProgress('Uploading story · ' + percent + '%'), signal);
    if (signal.aborted || !uploaded.id) throw new Error('Story media could not be uploaded');
    await publishMediaStory(token, uploaded.id, caption.trim());
  } else {
    await publishTextStory(token, caption.trim());
  }
  notifyStoryFeedChanged();
}
