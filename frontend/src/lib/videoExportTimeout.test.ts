import { afterEach, expect, it, vi } from 'vitest';
import { exportWatermarkedVideo } from './videoWatermark';

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it('releases resources when Android never resumes the audio context', async () => {
  vi.useFakeTimers();
  const close = vi.fn().mockResolvedValue(undefined);
  class AudioContext {
    resume() { return new Promise<void>(() => {}); }
    close = close;
  }
  class MediaRecorder { static isTypeSupported() { return true; } }
  class Canvas { captureStream() {} }
  const video = { pause: vi.fn(), removeAttribute: vi.fn(), load: vi.fn() };
  vi.stubGlobal('window', { AudioContext, MediaRecorder });
  vi.stubGlobal('document', { createElement: () => video });
  vi.stubGlobal('HTMLCanvasElement', Canvas);
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  const result = exportWatermarkedVideo({ url: 'https://example.test/video.mp4', handle: 'creator' });
  const check = expect(result).rejects.toThrow('stalled');
  await vi.advanceTimersByTimeAsync(30_000);
  await check;
  expect(close).toHaveBeenCalledOnce();
  expect(video.pause).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});
