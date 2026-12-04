import { describe, expect, it, vi } from 'vitest';
import { settleMediaPair, stopRoomTracks } from './liveMediaOperations';

describe('live media operations', () => {
  it('does not reject until a delayed sibling acquisition settles', async () => {
    let finish!: (value: string) => void;
    const late = new Promise<string>(resolve => { finish = resolve; });
    let settled = false;
    const task = settleMediaPair(Promise.reject(new Error('mic failed')), late).catch(error => { settled = true; return error; });
    await Promise.resolve();
    await Promise.resolve();
    expect(settled).toBe(false);
    finish('camera');
    expect(await task).toEqual(new Error('mic failed'));
    expect(settled).toBe(true);
  });
  it('keeps both successful publications', async () => {
    await expect(settleMediaPair(Promise.resolve('camera'), Promise.resolve('mic'))).resolves.toEqual(['camera', 'mic']);
  });
  it('stops every old room track even if one stop fails', () => {
    const bad = vi.fn(() => { throw new Error('already closed'); });
    const good = vi.fn();
    const room = { localParticipant: { trackPublications: new Map([['camera', { track: { stop: bad } }], ['mic', { track: { stop: good } }]]) } };
    stopRoomTracks(room);
    expect(bad).toHaveBeenCalledOnce();
    expect(good).toHaveBeenCalledOnce();
  });
});
