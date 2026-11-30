/** Opt-in, local-only media benchmark. No URLs, user IDs, tokens, SDP,
 * ICE addresses or raw stats are recorded. Never sends data over the network.
 */
export type BenchmarkRole = 'host' | 'viewer' | 'guest';
export type BenchmarkStage = 'capture-ready' | 'room-ready' | 'token-ready' | 'signal-start' | 'connected' | 'published' | 'first-frame' | 'first-frame-fallback' | 'failed' | 'ended';
type Playback = { total: number; dropped: number; width: number; height: number };
type Sample = { elapsedMs: number; fps: number; droppedFrames: number; renderedFrames: number; width: number; height: number };
type Report = { role: BenchmarkRole; stagesMs: Partial<Record<BenchmarkStage, number>>; connectionAttempts: number; reconnectMs: number[]; playback: Sample[] };
const rounded = (n: number) => Math.round(n * 10) / 10;

export function playbackDelta(before: Playback, after: Playback, elapsedMs: number): Sample | null {
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) return null;
  const total = after.total - before.total, dropped = after.dropped - before.dropped;
  if (![total,dropped,after.width,after.height].every(Number.isFinite) || total < 0 || dropped < 0 || dropped > total) return null;
  return { elapsedMs: rounded(elapsedMs), fps: rounded((total-dropped)*1000/elapsedMs), droppedFrames: dropped, renderedFrames: total-dropped, width: after.width, height: after.height };
}

export class LiveBenchmark {
  private readonly start: number;
  private readonly stages: Partial<Record<BenchmarkStage, number>> = {};
  private readonly reconnects: number[] = [];
  private readonly playback: Sample[] = [];
  private attempts = 0;
  private reconnectStart: number | null = null;
  private closed = false;
  constructor(readonly role: BenchmarkRole, private readonly clock: () => number, private readonly report: (value: Report) => void) {
    this.start = clock();
  }
  private emit() {
    try { this.report(this.snapshot()); } catch { /* Diagnostics cannot break media. */ }
  }
  mark(stage: BenchmarkStage) {
    if (this.closed || this.stages[stage] !== undefined) return;
    this.stages[stage] = rounded(this.clock() - this.start);
    this.emit();
  }
  attempt() { if (!this.closed) this.attempts++; }
  reconnecting() { if (!this.closed && this.reconnectStart === null) this.reconnectStart = this.clock(); }
  reconnected() {
    if (this.closed || this.reconnectStart === null) return;
    if (this.reconnects.length < 20) this.reconnects.push(rounded(this.clock()-this.reconnectStart));
    this.reconnectStart = null;
    this.emit();
  }
  sample(value: Sample) {
    if (this.closed || this.playback.length >= 12) return;
    this.playback.push({...value});
    this.emit();
  }
  finish(stage: 'ended' | 'failed') { if (!this.closed) { this.mark(stage); this.closed = true; } }
  snapshot(): Report {
    return { role: this.role, stagesMs: {...this.stages}, connectionAttempts: this.attempts, reconnectMs: [...this.reconnects], playback: this.playback.map(p=>({...p})) };
  }
}
/** Activated only on a deliberately selected test page. Logs bounded,
 * sanitized reports locally; no analytics ingestion, cookies or storage. */
export function beginLiveBenchmark(role: BenchmarkRole): LiveBenchmark | undefined {
  if (typeof window === 'undefined' || new URLSearchParams(window.location.search).get('liveBenchmark') !== '1') return;
  return new LiveBenchmark(role, () => performance.now(), report => console.info('[VANTA live benchmark]', JSON.stringify(report)));
}

/** Count a frame only after the browser actually presents it. Older engines
 * report loadeddata separately, never mislabel it as a presented frame.
 * Samples are per element; resets/switches never produce invented deltas. */
export function observeLivePlayback(video: HTMLVideoElement, benchmark: LiveBenchmark): () => void {
  let active = true;
  let frame: number | undefined;
  const onReady = () => {
    if (active && video.readyState >= 2 && video.videoWidth > 0) benchmark.mark('first-frame-fallback');
  };
  if (typeof video.requestVideoFrameCallback === 'function') {
    frame = video.requestVideoFrameCallback(() => { if (active) benchmark.mark('first-frame'); });
  } else {
    video.addEventListener('loadeddata', onReady);
    onReady();
  }
  const read = (): Playback | null => {
    if (typeof video.getVideoPlaybackQuality !== 'function') return null;
    const q = video.getVideoPlaybackQuality();
    return { total: q.totalVideoFrames, dropped: q.droppedVideoFrames, width: video.videoWidth, height: video.videoHeight };
  };
  let before = read(), time = performance.now(), count = 0;
  const timer = window.setInterval(() => {
    if (++count >= 12) window.clearInterval(timer);
    const now = performance.now(), after = read();
    if (active && before && after && !document.hidden) {
      const delta = playbackDelta(before, after, now-time);
      if (delta) benchmark.sample(delta);
    }
    before = after; time = now;
  }, 5000);
  return () => {
    active = false;
    window.clearInterval(timer);
    video.removeEventListener('loadeddata', onReady);
    if (frame !== undefined && typeof video.cancelVideoFrameCallback === 'function') video.cancelVideoFrameCallback(frame);
  };
}
