import { ConnectionState, RoomEvent, VideoQuality, type Room, type RemoteTrackPublication } from 'livekit-client';
import { normalizeViewerLink, ViewerQualityPolicy, type ViewerQualityCap } from './viewerQualityPolicy';

const quality = {low:VideoQuality.LOW, medium:VideoQuality.MEDIUM, high:VideoQuality.HIGH} as const;

/** Only for explicitly opted-in, subscribe-only experiment rooms with SDK
 * adaptiveStream disabled. Never changes subscriptions, audio or publishers. */
export function observeViewerQuality(room: Room, isCurrent: () => boolean): () => void {
  const policy = new ViewerQualityPolicy();
  let applied = new WeakMap<RemoteTrackPublication,{cap:ViewerQualityCap;track:unknown}>();
  let active = true;
  let lastLogged: ViewerQualityCap | undefined;
  const reset = () => { policy.reset(); applied = new WeakMap(); lastLogged = undefined; };
  const tick = () => {
    if (!active || !isCurrent() || room.state !== ConnectionState.Connected || document.hidden) return;
    // Avoid imposing a receive policy on a promoted guest/publisher.
    if (room.localParticipant.trackPublications.size > 0) return;
    const cap = policy.sample(normalizeViewerLink(room.localParticipant.connectionQuality), performance.now());
    room.remoteParticipants.forEach(participant => {
      participant.videoTrackPublications.forEach(pub => {
        if (!pub.isSubscribed || !pub.track) return;
        const prior = applied.get(pub);
        if (prior?.cap === cap && prior.track === pub.track) return;
        try {
          pub.setVideoQuality(quality[cap]);
          applied.set(pub,{cap,track:pub.track});
        } catch { /* Retry on a later tick; never interrupt playback. */ }
      });
    });
    if (lastLogged !== cap) {
      lastLogged = cap;
      // This is a requested cap, not observed decoded resolution or bandwidth.
      console.info('[VANTA viewer quality experiment]', JSON.stringify({requestedCap:cap}));
    }
  };
  const stateChanged = () => { reset(); tick(); };
  const visibilityChanged = () => { reset(); tick(); };
  room.on(RoomEvent.ConnectionStateChanged,stateChanged);
  room.on(RoomEvent.TrackSubscribed,tick);
  document.addEventListener('visibilitychange',visibilityChanged);
  const timer = window.setInterval(tick,2000);
  tick();
  return () => {
    active = false;
    window.clearInterval(timer);
    room.off(RoomEvent.ConnectionStateChanged,stateChanged);
    room.off(RoomEvent.TrackSubscribed,tick);
    document.removeEventListener('visibilitychange',visibilityChanged);
  };
}
