/** Serialize membership changes per stream inside this socket server.
 * Multiple connections for one account share a single DB membership.
 * The Socket.IO adapter supplies the current room membership. */
export class LivePresenceQueue {
  private tails = new Map<string, Promise<unknown>>();
  async run<T>(streamId: string, work: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(streamId) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(work);
    this.tails.set(streamId, next);
    try { return await next; }
    finally { if (this.tails.get(streamId) === next) this.tails.delete(streamId); }
  }
}
export function hasOtherViewer(sockets: Array<{ id: string; data: { userId?: string; streamId?: string | null; liveViewer?: boolean } }>, socketId: string, userId: string, streamId: string) {
  return sockets.some(s => s.id !== socketId && s.data.userId === userId && s.data.streamId === streamId && s.data.liveViewer === true);
}
