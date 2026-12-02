export function parseVoicePlaybackRate(raw: string | null): number {
  try {
    const speed = JSON.parse(raw || '{}')?.speed;
    return speed === '1.5' ? 1.5 : speed === '2' ? 2 : 1;
  } catch { return 1; }
}

export function getVoicePlaybackRate(): number {
  try { return parseVoicePlaybackRate(window.localStorage.getItem('vanta_voice_playback')); }
  catch { return 1; }
}

/** MediaRecorder WebM can report Infinity until playback has finished. */
export function finiteVoiceDuration(metadata: number, fallback = 0): number {
  return Number.isFinite(metadata) && metadata > 0 ? metadata : Number.isFinite(fallback) && fallback > 0 ? fallback : 0;
}
