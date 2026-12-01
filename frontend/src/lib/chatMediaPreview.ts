/** Shared, bounded media preview calculations. No synthetic audio amplitudes. */
export const WAVEFORM_BINS = 32;
export const WAVEFORM_MAX_BYTES = 2 * 1024 * 1024;
export function mediaTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const whole = Math.floor(seconds);
  return Math.floor(whole / 60) + ':' + String(whole % 60).padStart(2, '0');
}
export function seekTime(value: number, duration: number): number {
  return Number.isFinite(value) && Number.isFinite(duration) && duration > 0 ? Math.max(0, Math.min(value, duration)) : 0;
}
/** RMS per time bucket, sampled at bounded cost, normalized by the loudest bucket. */
export function waveformFromSamples(channels: readonly Float32Array[], bins = WAVEFORM_BINS): number[] {
  const count = Math.max(1, Math.min(64, Math.floor(bins) || WAVEFORM_BINS));
  const length = channels[0]?.length ?? 0;
  if (!length) return Array(count).fill(0);
  const values = Array.from({ length: count }, (_, bin) => {
    const start = Math.floor(bin * length / count);
    const end = Math.max(start + 1, Math.floor((bin + 1) * length / count));
    const stride = Math.max(1, Math.floor((end - start) / 1024));
    let sum = 0, samples = 0;
    for (const channel of channels.slice(0, 2)) {
      for (let i = start; i < Math.min(end, channel.length); i += stride) {
        const sample = channel[i];
        if (Number.isFinite(sample)) { sum += sample * sample; samples++; }
      }
    }
    return samples ? Math.sqrt(sum / samples) : 0;
  });
  const peak = Math.max(...values);
  return values.map(value => peak > 0 ? value / peak : 0);
}
export function canAnalyzeVoice(url: string, apiOrigin: string, size?: number): boolean {
  if (!Number.isFinite(size) || !size || size <= 0 || size > WAVEFORM_MAX_BYTES) return false;
  try {
    const parsed = new URL(url);
    return parsed.origin === new URL(apiOrigin).origin &&
      ['http:', 'https:'].includes(parsed.protocol) &&
      !parsed.username && !parsed.password && parsed.pathname.startsWith('/api/media/private/');
  } catch { return false; }
}
