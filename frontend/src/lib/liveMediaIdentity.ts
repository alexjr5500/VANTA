/** Preserve actual track object identity, not merely track IDs. */
export function sameMediaTracks(current: readonly MediaStreamTrack[], next: readonly MediaStreamTrack[]): boolean {
  return current.length === next.length && current.every(track => next.includes(track)) && next.every(track => current.includes(track));
}
export function reconcileLiveMedia(current: MediaStream | null, tracks: readonly MediaStreamTrack[]): MediaStream | null {
  const unique = [...new Set(tracks)].filter(track => track.readyState === 'live');
  if (!unique.length) return null;
  if (current && sameMediaTracks(current.getTracks(), unique)) return current;
  return new MediaStream(unique);
}
