/** Bounded waveform analysis; sample a limited number of points per bar. */
export const VOICE_WAVEFORM_LIMIT = 2 * 1024 * 1024;
export const VOICE_WAVEFORM_BARS = 36;
export function waveformPeaks(samples: Float32Array, bars = VOICE_WAVEFORM_BARS): number[] {
  const count = Math.max(1, Math.min(128, Math.floor(bars) || 1));
  const peaks = Array.from({ length: count }, (_, i) => {
    const from = Math.floor(i * samples.length / count);
    const end = Math.floor((i + 1) * samples.length / count);
    let peak = 0;
    const step = Math.max(1, Math.floor((end - from) / 1024));
    for (let j = from; j < end; j += step) peak = Math.max(peak, Math.abs(samples[j]) || 0);
    return peak;
  });
  const max = Math.max(...peaks, .001);
  return peaks.map(value => Math.max(8, Math.min(100, Math.round(value / max * 100))));
}
export function voiceSeekTime(fraction: number, duration: number): number {
  if (!Number.isFinite(fraction) || !Number.isFinite(duration) || duration <= 0) return 0;
  return Math.max(0, Math.min(1, fraction)) * duration;
}
export function canAnalyzeVoice(src: string, apiBase: string, size?: number): boolean {
  if (typeof size !== 'number' || !Number.isFinite(size) || size <= 0 || size > VOICE_WAVEFORM_LIMIT) return false;
  if (src.startsWith('blob:')) return true;
  try {
    const url = new URL(src), api = new URL(apiBase);
    return url.origin === api.origin && url.pathname.startsWith('/api/media/private/') && !url.username && !url.password;
  } catch { return false; }
}
/** Never download unbounded media, and do not attach WebAudio to the playing
 * element (doing so can silence cross-origin audio). */
export async function loadVoiceWaveform(src: string, signal: AbortSignal): Promise<number[] | null> {
  const response = await fetch(src, { signal, credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error' });
  if (!response.ok || !response.body) return null;
  const declared = Number(response.headers.get('content-length'));
  if (declared > VOICE_WAVEFORM_LIMIT) return null;
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > VOICE_WAVEFORM_LIMIT) return null;
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => undefined); }
  if (!length || signal.aborted || typeof AudioContext === 'undefined') return null;
  const data = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { data.set(chunk, offset); offset += chunk.byteLength; }
  const context = new AudioContext({ sampleRate: 8000 });
  try {
    const decoded = await context.decodeAudioData(data.buffer);
    return !signal.aborted && decoded.numberOfChannels > 0 ? waveformPeaks(decoded.getChannelData(0)) : null;
  } finally { await context.close().catch(() => undefined); }
}
