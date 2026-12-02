import { describe, expect, it } from 'vitest';
import { parseVoicePlaybackRate, finiteVoiceDuration } from './voicePlayback';

describe('voice playback rate', () => {
  it('uses supported device preferences', () => {
    expect(parseVoicePlaybackRate('{"speed":"1.5"}')).toBe(1.5);
    expect(parseVoicePlaybackRate('{"speed":"2"}')).toBe(2);
  });
  it('defaults safely for invalid or absent preferences', () => {
    for (const value of [null, 'null', 'bad json', '{"speed":"100"}', '{}']) expect(parseVoicePlaybackRate(value)).toBe(1);
  });
});

describe('voice duration fallback', () => {
  it('keeps recorded duration when WebM metadata is indefinite', () => {
    expect(finiteVoiceDuration(Infinity, 12.4)).toBe(12.4);
    expect(finiteVoiceDuration(NaN, 3)).toBe(3);
    expect(finiteVoiceDuration(9, 12)).toBe(9);
    expect(finiteVoiceDuration(Infinity, NaN)).toBe(0);
  });
});
