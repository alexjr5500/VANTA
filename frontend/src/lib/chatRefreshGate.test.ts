// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChatRefreshGate } from './chatRefreshGate';

afterEach(() => { vi.useRealTimers(); });

describe('chat list refresh guard', () => {
  it('coalesces overlapping requests for the same session and target', async () => {
    const gate = new ChatRefreshGate();
    let release!: () => void;
    const task = vi.fn(() => new Promise<void>(resolve => { release = resolve; }));
    const first = gate.run('session', 'chat-a', task);
    const second = gate.run('session', 'chat-a', task);
    expect(first).toBe(second);
    await Promise.resolve();
    expect(task).toHaveBeenCalledTimes(1);
    release();
    await first;
    const next = vi.fn(async () => {});
    await gate.run('session', 'chat-a', next);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('honors the server retry window without making another read', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1000);
    const gate = new ChatRefreshGate();
    const error = { statusCode: 429, data: { retryAfter: 20 } };
    await expect(gate.run('session', '', async () => { throw error; })).rejects.toBe(error);
    const task = vi.fn(async () => {});
    expect(gate.retryDelay('session')).toBe(20_000);
    await expect(gate.run('session', 'chat-b', task)).rejects.toBe(error);
    expect(task).not.toHaveBeenCalled();
    vi.setSystemTime(21_000);
    await gate.run('session', 'chat-b', task);
    expect(task).toHaveBeenCalledTimes(1);
  });

  it('does not carry another session’s cooldown or in-flight work into a new session', async () => {
    const gate = new ChatRefreshGate();
    let reject!: (error: unknown) => void;
    const old = gate.run('old', '', () => new Promise<void>((_, fail) => { reject = fail; }));
    const observed = old.catch(() => {});
    await Promise.resolve();
    await gate.run('new', '', async () => {});
    reject({ statusCode: 429, data: { retryAfter: 60 } });
    await observed;
    expect(gate.retryDelay('new')).toBe(0);
    await expect(gate.run('new', '', async () => {})).resolves.toBeUndefined();
  });

  it('does not turn ordinary errors into rate-limit cooldowns', async () => {
    const gate = new ChatRefreshGate();
    await expect(gate.run('session', '', async () => { throw new Error('offline'); })).rejects.toThrow('offline');
    expect(gate.retryDelay('session')).toBe(0);
    await expect(gate.run('session', '', async () => {})).resolves.toBeUndefined();
  });
});
