/** Clone only explicitly requested, already-enabled capture tracks.
 * The clone shares the existing device source but has an independent lifetime.
 * Caller owns every returned clone until publication/room teardown.
 * No permissions, devices or credentials are obtained by this helper.
 */
export type PreviewCaptureRequest = {camera:boolean;microphone:boolean};
export type PreviewCaptureClone = {source:'camera'|'microphone';track:MediaStreamTrack};

export function stopPreviewClones(clones: readonly PreviewCaptureClone[]): void {
  for (const {track} of clones) {
    try { track.stop(); } catch { /* Continue releasing other tracks. */ }
  }
}

export function cloneRequestedPreviewTracks(
  stream: MediaStream | undefined,
  requested: PreviewCaptureRequest,
): PreviewCaptureClone[] {
  const clones: PreviewCaptureClone[] = [];
  try {
    for (const source of ['camera','microphone'] as const) {
      if (!requested[source]) continue;
      const tracks = source === 'camera' ? stream?.getVideoTracks() : stream?.getAudioTracks();
      const track = tracks?.[0];
      const expected = source === 'camera' ? 'video' : 'audio';
      if (tracks?.length !== 1 || !track || track.kind !== expected || track.readyState !== 'live' ||
          !track.enabled || typeof track.clone !== 'function') {
        throw new Error('Requested preview capture is unavailable');
      }
      const copy = track.clone();
      if (copy === track) throw new Error('Preview clone must have independent lifetime');
      clones.push({source,track:copy});
      if (copy.kind !== expected || copy.readyState !== 'live' || !copy.enabled) {
        throw new Error('Preview clone is not ready');
      }
    }
    return clones;
  } catch (error) {
    stopPreviewClones(clones);
    throw error;
  }
}
