import { describe, expect, it } from 'vitest';
import { waveformFromSamples, canAnalyzeVoice, seekTime, mediaTime, WAVEFORM_MAX_BYTES } from './chatMediaPreview';

describe('Private chat media preview', () => {
  it('derives a waveform from actual amplitude and preserves silence', () => {
    expect(waveformFromSamples([new Float32Array([0,0,.5,.5,1,1,0,0])], 4)).toEqual([0,.5,1,0]);
    expect(waveformFromSamples([new Float32Array(32)], 4)).toEqual([0,0,0,0]);
  });
  it('handles empty input and bounded bucket counts', () => {
    expect(waveformFromSamples([], 4)).toEqual([0,0,0,0]);
    expect(waveformFromSamples([new Float32Array([1])], 1000)).toHaveLength(64);
  });
  it('only analyzes small, known-size private media on the configured API origin', () => {
    const origin = 'https://api.example.test';
    const url = origin + '/api/media/private/abc?token=test';
    expect(canAnalyzeVoice(url, origin, WAVEFORM_MAX_BYTES)).toBe(true);
    expect(canAnalyzeVoice(url, origin, WAVEFORM_MAX_BYTES + 1)).toBe(false);
    expect(canAnalyzeVoice(url, origin)).toBe(false);
    expect(canAnalyzeVoice('https://other.example.test/api/media/private/abc', origin, 200)).toBe(false);
    expect(canAnalyzeVoice(origin + '/uploads/audio.wav', origin, 200)).toBe(false);
    expect(canAnalyzeVoice('blob:local', origin, 200)).toBe(false);
  });
  it('clamps seek positions and formats real elapsed time', () => {
    expect(seekTime(-2, 30)).toBe(0);
    expect(seekTime(90, 30)).toBe(30);
    expect(seekTime(12, 30)).toBe(12);
    expect(seekTime(12, Infinity)).toBe(0);
    expect(mediaTime(125)).toBe('2:05');
  });
});
