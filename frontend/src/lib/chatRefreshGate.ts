// A page-local, session-scoped guard for overlapping chat list reads.
type RateLimitError = { statusCode?: number; data?: { retryAfter?: unknown } };

export class ChatRefreshGate {
  private session: string | null = null;
  private pending = new Map<string, Promise<void>>();
  private blockedUntil = 0;
  private blockedError: unknown;

  retryDelay(session: string, now = Date.now()): number {
    return this.session === session ? Math.max(0, this.blockedUntil - now) : 0;
  }

  observeFailure(session: string, error: unknown): void {
    const rateLimit = error as RateLimitError | null;
    if (this.session !== session || rateLimit?.statusCode !== 429) return;
    const seconds = Number(rateLimit.data?.retryAfter);
    const delay = Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds * 1000) : 60_000;
    this.blockedUntil = Math.max(this.blockedUntil, Date.now() + delay);
    this.blockedError = error;
  }

  run(session: string, key: string, task: () => Promise<void>): Promise<void> {
    if (this.session !== session) {
      this.session = session;
      this.pending.clear();
      this.blockedUntil = 0;
      this.blockedError = undefined;
    }
    const existing = this.pending.get(key);
    if (existing) return existing;
    if (this.retryDelay(session) > 0) return Promise.reject(this.blockedError);
    const request = Promise.resolve().then(task).catch((error: unknown) => {
      this.observeFailure(session, error);
      throw error;
    });
    this.pending.set(key, request);
    const cleanup = () => {
      if (this.pending.get(key) === request) this.pending.delete(key);
    };
    void request.then(cleanup, cleanup);
    return request;
  }
}
