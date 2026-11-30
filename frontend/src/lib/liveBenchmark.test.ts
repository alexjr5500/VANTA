import { describe, expect, it, vi } from 'vitest';
import { LiveBenchmark, playbackDelta } from './liveBenchmark';

describe('local-only live benchmark', () => {
  it('uses one monotonic attempt, deduplicates stages and records reconnect time', () => {
    let now = 100; const output = vi.fn();
    const b = new LiveBenchmark('viewer', () => now, output);
    now=140; b.mark('room-ready');
    now=180; b.mark('room-ready'); b.attempt(); b.attempt();
    now=250; b.mark('connected');
    now=320; b.mark('first-frame');
    now=500; b.reconnecting(); now=550; b.reconnecting(); now=900; b.reconnected();
    expect(b.snapshot()).toMatchObject({role:'viewer',stagesMs:{'room-ready':40,connected:150,'first-frame':220},connectionAttempts:2,reconnectMs:[400]});
    b.finish('ended'); now=1000; b.mark('failed'); b.reconnected();
    expect(b.snapshot().stagesMs.failed).toBeUndefined();
    expect(output).toHaveBeenCalled();
  });
  it('calculates presented frame rate and refuses counter resets', () => {
    const before={total:100,dropped:5,width:1280,height:720};
    expect(playbackDelta(before,{...before,total:250,dropped:10},5000)).toEqual({elapsedMs:5000,fps:29,droppedFrames:5,renderedFrames:145,width:1280,height:720});
    expect(playbackDelta(before,{...before,total:10},5000)).toBeNull();
    expect(playbackDelta(before,{...before,total:101,dropped:10},5000)).toBeNull();
    expect(playbackDelta(before,before,0)).toBeNull();
  });
  it('caps playback records and never lets the logger break media', () => {
    const b = new LiveBenchmark('host',()=>100,()=>{throw Error('logging unavailable')});
    b.mark('published');
    for(let i=0;i<50;i++) b.sample({elapsedMs:5000,fps:30,droppedFrames:0,renderedFrames:150,width:720,height:1280});
    expect(b.snapshot().playback).toHaveLength(12);
  });
});
