import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HOME_SNOW_DURATION_MS, HOME_SNOW_INTERVAL_MS, startHomeSnowCycle } from './homeChristmasSnow';

describe('Home Christmas snowfall timing', () => {
  let last: number | null;
  let changes: boolean[];
  const cycle = () => startHomeSnowCycle({
    readLastBurst: () => last,
    recordBurst: timestamp => { last = timestamp; },
    onVisible: value => changes.push(value),
  });

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-20T10:00:00Z'));
    last = null;
    changes = [];
  });
  afterEach(() => vi.useRealTimers());

  it('shows eight seconds of snow every five minutes from the first burst', () => {
    expect(HOME_SNOW_DURATION_MS).toBe(8000);
    expect(HOME_SNOW_INTERVAL_MS).toBe(300000);
    const stop = cycle();
    expect(changes).toEqual([true]);
    vi.advanceTimersByTime(HOME_SNOW_DURATION_MS - 1);
    expect(changes).toEqual([true]);
    vi.advanceTimersByTime(1);
    expect(changes).toEqual([true, false]);
    vi.advanceTimersByTime(HOME_SNOW_INTERVAL_MS - HOME_SNOW_DURATION_MS - 1);
    expect(changes).toEqual([true, false]);
    vi.advanceTimersByTime(1);
    expect(changes).toEqual([true, false, true]);
    stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('cancels an active burst immediately and does not replay on return', () => {
    const stop = cycle();
    vi.advanceTimersByTime(1000);
    stop();
    expect(changes).toEqual([true, false]);
    vi.advanceTimersByTime(5000);
    expect(vi.getTimerCount()).toBe(0);
    const resume = cycle();
    expect(changes).toEqual([true, false]);
    vi.advanceTimersByTime(HOME_SNOW_INTERVAL_MS - 6000);
    expect(changes).toEqual([true, false, true]);
    resume();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('honors existing session history and cancels waiting timers on opt-out', () => {
    last = Date.now() - 40000;
    const stop = cycle();
    expect(changes).toEqual([]);
    stop();
    vi.advanceTimersByTime(HOME_SNOW_INTERVAL_MS * 2);
    expect(changes).toEqual([false]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not overlap bursts when resumed after the five-minute interval', () => {
    last = Date.now() - HOME_SNOW_INTERVAL_MS - 1000;
    const stop = cycle();
    expect(changes).toEqual([true]);
    vi.advanceTimersByTime(HOME_SNOW_DURATION_MS);
    expect(changes).toEqual([true, false]);
    stop();
  });
});
