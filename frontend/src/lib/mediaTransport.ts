/** Initial provider-independent connection boundary. Credentials are issued
 * by the authenticated backend; this layer never grants roles, mints tokens,
 * switches providers implicitly, or authorizes fallback.
 */
export type MediaProviderId = 'livekit' | 'agora';
export type MediaJoinCredential =
  | { provider: 'livekit'; endpoint: string; token: string; room: string }
  | { provider: 'agora'; appId: string; channel: string; uid: number | string; token: string };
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
