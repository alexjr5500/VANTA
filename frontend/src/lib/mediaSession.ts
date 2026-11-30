import type { MediaConnectionTransport, MediaJoinCredential, MediaProviderId } from './mediaTransport';

/** Prototype session lifecycle shared by providers. The authenticated
 * server-issued credential chooses the provider; a caller cannot silently
 * switch or retry with another provider. Construct a new engine after a
 * failed cleanup. No production provider configuration or SDK import. */
export type MediaSessionState = 'idle' | 'joining' | 'joined' | 'leaving' | 'broken';
export type MediaTransportFactories = Partial<Record<MediaProviderId, () => MediaConnectionTransport>>;

export function createMediaSession(factories: MediaTransportFactories) {
  let state: MediaSessionState = 'idle';
  let active: MediaConnectionTransport | undefined;
  let queue: Promise<unknown> = Promise.resolve();
  const allowed = {...factories};
  function serial<T>(task: () => Promise<T>): Promise<T> {
    const next = queue.then(task);
    queue = next.catch(() => undefined);
    return next;
  }
  async function cleanup() {
    state = 'leaving';
    try {
      await active?.leave();
      active = undefined;
      state = 'idle';
    } catch {
      state = 'broken';
      throw new Error('Media cleanup failed; discard session');
    }
  }
  return {
    get state(): MediaSessionState { return state; },
    get provider(): MediaProviderId | undefined { return active?.provider; },
    join(credential: MediaJoinCredential) {
      const requested = {...credential};
      return serial(async () => {
        if (state !== 'idle') throw new Error('Explicit leave required before another media join');
        if (requested.provider !== 'livekit' && requested.provider !== 'agora') throw new Error('Unsupported media provider');
        const factory = allowed[requested.provider];
        if (!factory) throw new Error('Media provider is not enabled');
        const transport = factory();
        if (transport.provider !== requested.provider) throw new Error('Media provider mismatch');
        active = transport;
        state = 'joining';
        try {
          await transport.join(requested);
          state = 'joined';
        } catch (error) {
          await cleanup();
          throw error;
        }
      });
    },
    leave() {
      return serial(async () => {
        if (state === 'broken') throw new Error('Media cleanup failed; discard session');
        if (state !== 'idle') await cleanup();
      });
    },
  };
}
