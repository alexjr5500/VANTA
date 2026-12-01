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

describe('viewer presentation recovery', () => {
  it('separates signaling duration from the first post-reconnect presented frame', () => {
    let now = 100; const output = vi.fn();
    const b = new LiveBenchmark('viewer', () => now, output);
    now = 500; b.reconnecting();
    now = 900; b.reconnected();
    const pending = b.pendingViewerRecovery()!;
    expect(b.snapshot().viewerRecovery).toEqual([{signalMs:400,firstPresentedFrameMs:null,status:'awaiting-frame'}]);
    now = 1100;
    b.viewerFramePresented(pending.generation,899);
    b.viewerFramePresented(pending.generation,1101);
    b.viewerFramePresented(pending.generation,NaN);
    expect(b.snapshot().viewerRecovery[0].status).toBe('awaiting-frame');
    b.viewerFramePresented(pending.generation,1050);
    expect(b.snapshot().viewerRecovery).toEqual([{signalMs:400,firstPresentedFrameMs:550,status:'presented'}]);
    b.viewerFramePresented(pending.generation,1100);
    expect(b.snapshot().viewerRecovery[0].firstPresentedFrameMs).toBe(550);
    expect(b.pendingViewerRecovery()).toBeNull();
    expect(output).toHaveBeenCalled();
  });

  it('rejects stale generation callbacks and records interrupted attempts', () => {
    let now = 0; const b = new LiveBenchmark('viewer', () => now, () => undefined);
    now = 100; b.reconnecting(); b.reconnecting();
    now = 200; b.reconnected();
    const stale = b.pendingViewerRecovery()!;
    now = 300; b.reconnecting();
    now = 400; b.reconnected();
    const current = b.pendingViewerRecovery()!;
    now = 500; b.viewerFramePresented(stale.generation,450);
    expect(b.snapshot().viewerRecovery.map(r=>r.status)).toEqual(['superseded','awaiting-frame']);
    b.viewerFramePresented(current.generation,450);
    now = 600; b.reconnecting(); b.finish('ended');
    expect(b.snapshot().viewerRecovery.map(r=>r.status)).toEqual(['superseded','presented','ended']);
    expect(b.pendingViewerRecovery()).toBeNull();
  });

  it('does not treat local host preview as remote viewer recovery', () => {
    let now = 0; const b = new LiveBenchmark('host', () => now, () => undefined);
    now = 100; b.reconnecting();
    now = 200; b.reconnected();
    expect(b.snapshot().reconnectMs).toEqual([100]);
    expect(b.snapshot().viewerRecovery).toEqual([]);
    expect(b.pendingViewerRecovery()).toBeNull();
  });

  it('notifies observer lifecycle and keeps incomplete attempts visible', () => {
    let now = 0; const b = new LiveBenchmark('viewer', () => now, () => undefined);
    const listener = vi.fn(); const unsubscribe = b.subscribeViewerRecovery(listener);
    now = 100; b.reconnecting();
    now = 200; b.reconnected();
    expect(listener).toHaveBeenCalledTimes(2);
    unsubscribe(); b.finish('failed');
    expect(listener).toHaveBeenCalledTimes(2);
    expect(b.snapshot().viewerRecovery[0]).toEqual({signalMs:100,firstPresentedFrameMs:null,status:'ended'});
  });

  it('bounds recovery records even when repeated reconnects never present a frame', () => {
    let now = 0; const b = new LiveBenchmark('viewer', () => now, () => undefined);
    for (let i = 0; i < 30; i++) {
      now += 100; b.reconnecting();
      now += 100; b.reconnected();
    }
    expect(b.snapshot().viewerRecovery).toHaveLength(20);
    expect(b.snapshot().reconnectMs).toHaveLength(20);
    expect(b.pendingViewerRecovery()).toBeNull();
    expect(b.snapshot().viewerRecovery[19].status).toBe('superseded');
  });
});
