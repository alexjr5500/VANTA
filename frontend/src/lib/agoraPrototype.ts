/** Isolated Agora Web SDK v4 prototype. Inject an explicitly created
 * mode=live client from a future test-only SDK loader. No SDK import, env
 * variables, token issuer, app registration, or production entry point.
 * Reference: https://api-ref.agora.io/en/video-sdk/web/4.x/interfaces/iagorartcclient.html
 */
import type { InteractiveMediaTransport, MediaIdentity, MediaJoinCredential, MediaPublication, MediaRole, MediaSource } from './mediaTransport';

export interface AgoraRemoteUserPort { uid: MediaIdentity; hasAudio: boolean; hasVideo: boolean }
export interface AgoraClientPort<T, R> {
  setClientRole(role: 'host' | 'audience'): Promise<void>;
  join(appId: string, channel: string, token: string, uid: MediaIdentity): Promise<MediaIdentity>;
  leave(): Promise<void>;
  publish(tracks: T[]): Promise<void>;
  unpublish(tracks: T[]): Promise<void>;
  readonly remoteUsers: readonly AgoraRemoteUserPort[];
  subscribe(uid: MediaIdentity, kind: 'audio' | 'video'): Promise<R>;
}
type AgoraCredential = Extract<MediaJoinCredential, {provider:'agora'}>;
function validCredential(c: AgoraCredential) {
  const validUid = typeof c.uid === 'number'
    ? Number.isInteger(c.uid) && c.uid > 0 && c.uid <= 4294967295
    : typeof c.uid === 'string' && c.uid.trim().length > 0;
  return !!c.appId.trim() && !!c.channel.trim() && !!c.token.trim() && validUid &&
    (c.role === 'host' || c.role === 'viewer' || c.role === 'guest');
}
/** Serialize SDK transitions and do not allow reuse after uncertain cleanup.
 * Explicit leave is required before joining another channel or role. No
 * implicit switching or client-side role promotion. */
export function createAgoraPrototype<T,R>(client: AgoraClientPort<T,R>): InteractiveMediaTransport<T,R> {
  let state: 'idle' | 'joined' | 'broken' = 'idle';
  let role: MediaRole | undefined;
  let queue: Promise<unknown> = Promise.resolve();
  const published = new Map<MediaSource,T>();
  function serial<V>(task:()=>Promise<V>):Promise<V> {
    const next = queue.then(task, task);
    queue = next.catch(()=>undefined);
    return next;
  }
  function requireJoined() { if (state !== 'joined') throw new Error('Media session is not joined'); }
  async function cleanup() {
    try {
      await client.leave();
      state = 'idle'; role = undefined; published.clear();
    } catch {
      state = 'broken'; role = undefined; published.clear();
      throw new Error('Agora cleanup failed; discard this client');
    }
  }
  return {
    provider:'agora',
    join(credential) {
      return serial(async()=>{
        if (credential.provider !== 'agora') throw new Error('Media provider mismatch');
        if (!validCredential(credential)) throw new Error('Incomplete Agora credential');
        if (state !== 'idle') throw new Error('Explicit leave required before another join');
        try {
          await client.setClientRole(credential.role === 'viewer' ? 'audience' : 'host');
          const identity = await client.join(credential.appId, credential.channel, credential.token, credential.uid);
          if (identity !== credential.uid) throw new Error('Agora identity mismatch');
          state = 'joined'; role = credential.role;
        } catch (error) {
          await cleanup();
          throw error;
        }
      });
    },
    leave() {
      return serial(async()=>{ if (state !== 'idle') await cleanup(); });
    },
    publish(publications: readonly MediaPublication<T>[]) {
      // Copy list before queueing; the caller cannot mutate its membership.
      const requested = publications.map(p=>({...p}));
      return serial(async()=>{
        requireJoined();
        if (role === 'viewer') throw new Error('Viewer publication denied');
        if (!requested.length) return;
        const sources = new Set<MediaSource>();
        for (const p of requested) {
          if (!['camera','microphone','screen'].includes(p.source)) throw new Error('Invalid media source');
          if (role === 'guest' && p.source === 'screen') throw new Error('Guest screen publication denied');
          if (p.track == null || sources.has(p.source) || published.has(p.source)) throw new Error('Duplicate or missing media track');
          sources.add(p.source);
        }
        // Agora Web supports one outgoing video track per client.
        if ((sources.has('camera') || published.has('camera')) && (sources.has('screen') || published.has('screen'))) throw new Error('Unpublish existing video source first');
        try {
          await client.publish(requested.map(p=>p.track));
          for (const p of requested) published.set(p.source,p.track);
        } catch(error) {
          await cleanup(); throw error;
        }
      });
    },
    unpublish(sources) {
      const requested = [...new Set(sources)];
      return serial(async()=>{
        requireJoined();
        const tracks = requested.filter(s=>published.has(s)).map(s=>published.get(s)!);
        if (!tracks.length) return;
        try { await client.unpublish(tracks); for(const s of requested)published.delete(s); }
        catch(error){await cleanup();throw error;}
      });
    },
    subscribe(identity,kind) {
      return serial(async()=>{
        requireJoined();
        if(kind !== 'audio' && kind !== 'video') throw new Error('Invalid media kind');
        const user = client.remoteUsers.find(u=>u.uid===identity);
        if (!user || !(kind === 'audio' ? user.hasAudio : user.hasVideo)) throw new Error('Remote track unavailable');
        return client.subscribe(identity,kind);
      });
    },
  };
}
