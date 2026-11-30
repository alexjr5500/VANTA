/** Initial provider-independent connection boundary. Credentials are issued
 * by the authenticated backend; this layer never grants roles, mints tokens,
 * switches providers implicitly, or authorizes fallback.
 */
export type MediaProviderId = 'livekit' | 'agora';
export type MediaRole = 'host' | 'viewer' | 'guest';
export type MediaSource = 'camera' | 'microphone' | 'screen';
export type MediaIdentity = string | number;
export type MediaJoinCredential =
  | { provider: 'livekit'; endpoint: string; token: string; room: string }
  | { provider: 'agora'; appId: string; channel: string; uid: MediaIdentity; token: string; role: MediaRole };
export interface MediaConnectionTransport {
  readonly provider: MediaProviderId;
  join(credential: MediaJoinCredential): Promise<void>;
  leave(): Promise<void>;
}
export interface LiveKitConnectionPort {
  connect(endpoint: string, token: string): Promise<unknown>;
  disconnect(): Promise<unknown> | void;
}
export function createLiveKitTransport(room: LiveKitConnectionPort): MediaConnectionTransport {
  return {
    provider: 'livekit',
    async join(credential) {
      if (credential.provider !== 'livekit') throw new Error('Media provider mismatch');
      if (!credential.endpoint || !credential.token || !credential.room) throw new Error('Incomplete media credential');
      await room.connect(credential.endpoint, credential.token);
    },
    async leave() { await room.disconnect(); },
  };
}

/** Prototype publication contract. A provider-native track is opaque here:
 * track creation and ownership stay with the capture adapter. Server token
 * privileges, not these client-side checks, are the security boundary. */
export interface MediaPublication<T> {
  source: MediaSource;
  track: T;
}
export interface InteractiveMediaTransport<T, R> extends MediaConnectionTransport {
  publish(publications: readonly MediaPublication<T>[]): Promise<void>;
  unpublish(sources: readonly MediaSource[]): Promise<void>;
  subscribe(identity: MediaIdentity, kind: 'audio' | 'video'): Promise<R>;
}
