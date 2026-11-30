import Redis from 'ioredis';
import { createAdapter } from '@socket.io/redis-adapter';
import type { Server } from 'socket.io';
import { checkLocalLiveRate, checkRedisLiveRate, type LiveRateCheck } from '../security/liveRateLimiter';

export interface RealtimeRedisConfig {
  url: string;
  channelPrefix: string;
  transport: 'websocket' | 'sticky';
}

/** Disabled unless explicitly enabled; no localhost/default Redis or channel fallback. */
export function realtimeRedisConfig(env: Record<string, string | undefined>): RealtimeRedisConfig | null {
  if (env.VANTA_SOCKET_REDIS_ENABLED !== 'true') return null;
  const url = env.VANTA_SOCKET_REDIS_URL;
  const channelPrefix = env.VANTA_SOCKET_REDIS_PREFIX;
  const transport = env.VANTA_SOCKET_REDIS_TRANSPORT;
  if (!url || !channelPrefix || !/^vanta:[a-zA-Z0-9_-]{1,60}:socket$/.test(channelPrefix) ||
      (transport !== 'websocket' && transport !== 'sticky')) {
    throw new Error('Explicit isolated realtime Redis URL, prefix and transport policy required');
  }
  try {
    if (!['redis:', 'rediss:'].includes(new URL(url).protocol)) throw new Error();
  } catch {
    throw new Error('Invalid realtime Redis URL');
  }
  return { url, channelPrefix, transport };
}

/**
 * Socket.IO's Redis adapter performs fire-and-forget publish calls. Observe
 * rejected commands even when the caller discards the promise, but return the
 * original promise so callers that await a publish still see its failure.
 * Do not queue, retry, or claim delivery of a failed broadcast.
 */
export function observePublishFailure<T>(result: Promise<T>, report: () => void): Promise<T> {
  void result.catch(() => { try { report(); } catch { /* diagnostics must not reject */ } });
  return result;
}

/** Separate pub/sub clients: no application cache commands on the subscriber. */
export class RealtimeRedisAdapter {
  private publisher?: Redis;
  private subscriber?: Redis;
  private installed = false;

  constructor(private readonly config: RealtimeRedisConfig | null) {}

  get ready(): boolean {
    return !this.config || (this.installed && this.publisher?.status === 'ready' && this.subscriber?.status === 'ready');
  }

  /** One authoritative quota across nodes whenever realtime Redis is enabled. */
  checkLiveRate: LiveRateCheck = async (userId, action) => {
    if (!this.config) return checkLocalLiveRate(userId, action);
    if (!this.ready || !this.publisher) throw new Error('Shared live rate limiter unavailable');
    return checkRedisLiveRate(this.publisher, this.config.channelPrefix, userId, action);
  };

  async start(io: Server): Promise<void> {
    if (!this.config) return;
    if (this.publisher || this.subscriber) throw new Error('Realtime adapter already initialized');
    const options = {
      lazyConnect: true, enableOfflineQueue: false, connectTimeout: 5000,
      commandTimeout: 5000, maxRetriesPerRequest: 1,
      retryStrategy: (attempt: number) => Math.min(attempt * 100, 2000),
    };
    const publisher = new Redis(this.config.url, options);
    const subscriber = new Redis(this.config.url, options);
    // Preserve ioredis's overloaded method contract and its original receiver.
    // The adapter may discard the returned promise when broadcasting.
    const publish = publisher.publish.bind(publisher);
    let lastPublishWarning = 0;
    publisher.publish = ((...args: Parameters<typeof publish>) => {
      const result = Reflect.apply(publish, publisher, args) as Promise<number>;
      return observePublishFailure(result, () => {
        const now = Date.now();
        if (now - lastPublishWarning >= 30_000) {
          lastPublishWarning = now;
          console.warn('[RealtimeRedis] Publish failed; realtime delivery not confirmed');
        }
      });
    }) as typeof publisher.publish;
    this.publisher = publisher;
    this.subscriber = subscriber;
    publisher.on('error', () => console.warn('[RealtimeRedis] Publisher error'));
    subscriber.on('error', () => console.warn('[RealtimeRedis] Subscriber error'));
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        Promise.all([publisher.connect(), subscriber.connect()]),
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('Realtime Redis deadline')), 8000); }),
      ]);
      if (publisher.status !== 'ready' || subscriber.status !== 'ready') throw new Error('Not ready');
      io.adapter(createAdapter(publisher, subscriber, {
        key: this.config.channelPrefix, requestsTimeout: 3000, publishOnSpecificResponseChannel: true,
      }));
      this.installed = true;
    } catch {
      this.close();
      throw new Error('Realtime Redis adapter startup failed');
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  close(): void {
    this.installed = false;
    this.publisher?.disconnect();
    this.subscriber?.disconnect();
    this.publisher = undefined;
    this.subscriber = undefined;
  }
}
