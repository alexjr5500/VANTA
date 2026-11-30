/** Provider-neutral capture policy and stable media identity. */
export type LiveCaptureQuality = 'auto' | '480p' | '720p' | '1080p';
export function liveCaptureQuality(quality: LiveCaptureQuality): Exclude<LiveCaptureQuality, 'auto'> {
  return quality === 'auto' ? '720p' : quality;
}
export function liveEncodingTier(settings?: Pick<MediaTrackSettings, 'width' | 'height'> | null): '480p' | '720p' | '1080p' {
  const w = settings?.width, h = settings?.height;
  if (!w || !h || w <= 0 || h <= 0 || !Number.isFinite(w) || !Number.isFinite(h)) return '720p';
  const shortEdge = Math.min(w, h);
  return shortEdge > 720 ? '1080p' : shortEdge > 480 ? '720p' : '480p';
}
/** Compare track objects, not IDs alone. Ignore ordering. */
export function sameMediaTracks(current: readonly MediaStreamTrack[], next: readonly MediaStreamTrack[]): boolean {
  return current.length === next.length && current.every(track => next.includes(track)) && next.every(track => current.includes(track));
}
export function reconcileLiveMedia(current: MediaStream | null, tracks: readonly MediaStreamTrack[]): MediaStream | null {
  const unique = [...new Set(tracks)].filter(track => track.readyState === 'live');
  if (!unique.length) return null;
  if (current && sameMediaTracks(current.getTracks(), unique)) return current;
  return new MediaStream(unique);
}
