import { apiGet, apiPost, apiUpload } from '@/lib/apiClient';
import { sameSessionIdentity } from '@/lib/sessionSnapshot';

type Saved = { id: string; url: string };
type ChunkState = { status: string; receivedIndexes: number[]; totalChunks: number; chunkSize: number; expiresAt?: string };
export const PRIVATE_POST_STAGING = process.env.NEXT_PUBLIC_PRIVATE_POST_STAGING_ENABLED === 'true';

export function canStagePostFile(file: File, kind: 'image' | 'video'): boolean {
  return PRIVATE_POST_STAGING && typeof crypto !== 'undefined' && !!crypto.randomUUID &&
    file.size > 0 && file.size <= 100 * 1024 * 1024 && file.type.startsWith(kind + '/');
}

/** Only private immutable chunks are sent before submission. This handle is
 * transferred from the composer to postStore; complete is called only there. */
export class PostDraftStage {
  private sessionId?: string;
  private attempt?: Promise<void>;
  private controller?: AbortController;
  private abandoned = false;
  private completing = false;
  private readonly draftId = 'draft-stage-' + crypto.randomUUID();
  ready = false;
  failed = false;

  constructor(readonly file: File, readonly kind: 'image' | 'video',
    private readonly firstToken: string, private readonly access: () => string | null) {}

  private token(): string {
    const token = this.access();
    if (!token || !sameSessionIdentity(this.firstToken, token)) throw new Error('Draft session changed.');
    return token;
  }

  prepare(): Promise<void> {
    if (this.attempt) return this.attempt;
    if (this.abandoned) return Promise.reject(new Error('Draft was discarded.'));
    const controller = new AbortController();
    this.controller = controller;
    const run = async () => {
      this.ready = false;
      this.failed = false;
      if (!navigator.onLine) throw new Error('Offline');
      if (!this.sessionId) {
        const init = await apiPost<{sessionId: string}>('/api/upload/chunk/init', {
          fileName: this.file.name, fileSize: this.file.size, mimeType: this.file.type,
          category: this.kind === 'image' ? 'post-image' : 'post-video', recordId: this.draftId,
        }, this.token(), undefined, { noRetry: true });
        if (!init.sessionId) throw new Error('Could not start draft preparation.');
        this.sessionId = init.sessionId;
        if (this.abandoned) { await this.discard(); throw new Error('Draft was discarded.'); }
      }
      const state = await apiGet<ChunkState>('/api/upload/chunk/' + this.sessionId, this.token(), { skipCache: true });
      if (state.status === 'COMPLETE' && this.completing) return;
      if (state.status !== 'ACTIVE' || !Array.isArray(state.receivedIndexes) ||
          state.chunkSize !== 5 * 1024 * 1024 || state.totalChunks !== Math.ceil(this.file.size / state.chunkSize) ||
          !state.expiresAt || new Date(state.expiresAt).getTime() <= Date.now()) throw new Error('Draft preparation expired or is unavailable.');
      const received = new Set(state.receivedIndexes);
      for (let index = 0; index < state.totalChunks; index++) {
        if (controller.signal.aborted || this.abandoned) throw new Error('Draft preparation paused.');
        if (received.has(index)) continue;
        const form = new FormData();
        form.append('sessionId', this.sessionId);
        form.append('index', String(index));
        form.append('chunk', this.file.slice(index * state.chunkSize, (index + 1) * state.chunkSize), 'part');
        await apiUpload('/api/upload/chunk/part', form, this.token(), 'POST', undefined, controller.signal);
      }
      if (controller.signal.aborted || this.abandoned) throw new Error('Draft preparation paused.');
      this.ready = true;
    };
    this.attempt = run().catch(reason => { this.failed = true; throw reason; })
      .finally(() => { this.attempt = undefined; this.controller = undefined; });
    return this.attempt;
  }

  /** Do not cancel/reset an ambiguous completion; retry the exact session. */
  async finalizeAfterSubmit(signal: AbortSignal): Promise<Saved | null> {
    // A changed login is a hard stop, never a fallback authorization for
    // uploading an older account's staged file under a new session.
    this.token();
    const pause = () => this.controller?.abort();
    if (signal.aborted) throw new Error('Cancelled');
    signal.addEventListener('abort', pause, { once: true });
    try {
      if (!this.completing) {
        try {
          if (this.attempt) await this.attempt.catch(() => {});
          if (signal.aborted) throw new Error('Cancelled');
          // Re-read server chunk state after interruption, including when
          // staging was on a different instance or the local flag is stale.
          await this.prepare();
        } catch (reason) {
          if (signal.aborted) throw reason;
          this.token(); // Fence the fallback even if the login changed mid-transfer.
          // No completion has been attempted: the normal upload is a safe
          // fallback when staging is disabled, expired or unavailable.
          await this.discard();
          return null;
        }
      }
      if (signal.aborted) throw new Error('Cancelled');
      if (!this.sessionId) throw new Error('Draft session unavailable.');
      this.completing = true;
      return await apiPost<Saved>('/api/upload/chunk/complete', { sessionId: this.sessionId }, this.token(), undefined, { noRetry: true });
    } finally { signal.removeEventListener('abort', pause); }
  }

  async discard(): Promise<void> {
    if (this.completing) return;
    this.abandoned = true;
    this.controller?.abort();
    if (this.sessionId) {
      try { await apiPost('/api/upload/chunk/' + this.sessionId + '/abort', {}, this.token()); }
      catch { /* owner-fenced expiry cleanup is the fallback */ }
    }
  }
}
