import { describe, it, expect, vi } from 'vitest';
import { CaptureLifetime } from './captureLifetime';

describe('live capture lifetime', () => {
  const media = () => {
    const stop = vi.fn();
    return { stop, stream: { getTracks: () => [{ stop }] as unknown as MediaStreamTrack[] } };
  };
  it('releases every track returned after cancellation', () => {
    const lifetime = new CaptureLifetime();
    const old = lifetime.snapshot();
    const a = vi.fn(), b = vi.fn();
    lifetime.invalidate();
    expect(() => lifetime.accept(old, { getTracks: () => [{ stop: a }, { stop: b }] as unknown as MediaStreamTrack[] })).toThrow('cancelled');
    expect(a).toHaveBeenCalledOnce();
    expect(b).toHaveBeenCalledOnce();
  });
  it('immediately releases an acquired but uncommitted preview during teardown', () => {
    const lifetime = new CaptureLifetime();
    const { stop, stream } = media();
    lifetime.accept(lifetime.snapshot(), stream);
    lifetime.invalidate();
    expect(stop).toHaveBeenCalledOnce();
  });
  it('transfers ownership to the committed preview without retaining a reference', () => {
    const lifetime = new CaptureLifetime();
    const { stop, stream } = media();
    lifetime.accept(lifetime.snapshot(), stream);
    lifetime.release(stream);
    lifetime.invalidate();
    expect(stop).not.toHaveBeenCalled();
  });
  it('does not stop an active generation', () => {
    const lifetime = new CaptureLifetime();
    const { stop, stream } = media();
    lifetime.accept(lifetime.snapshot(), stream);
    expect(stop).not.toHaveBeenCalled();
  });
  it('never lets late results interfere with a new session', () => {
    const lifetime = new CaptureLifetime();
    const previous = lifetime.snapshot();
    lifetime.invalidate();
    const next = lifetime.snapshot();
    const stale = media(), active = media();
    expect(() => lifetime.accept(previous, stale.stream)).toThrow();
    lifetime.accept(next, active.stream);
    expect(stale.stop).toHaveBeenCalledOnce();
    expect(active.stop).not.toHaveBeenCalled();
  });
});
