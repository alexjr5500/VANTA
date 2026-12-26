export default function ReelTimelineControl({ progress, video, detail }: {
  progress: number; video: () => HTMLVideoElement | null; detail?: boolean;
}) {
  return <input type="range" min={0} max={100} step={0.1} aria-label="Seek reel"
    value={Number.isFinite(progress) ? progress : 0}
    className={'absolute inset-x-0 z-30 h-6 w-full touch-none cursor-pointer accent-theme-accent-base ' +
      (detail ? 'bottom-[var(--vanta-edge-safe-bottom,0px)]' : 'bottom-[var(--vanta-native-reel-action-offset,4rem)]')}
    onChange={event => {
      const player = video();
      if (player && Number.isFinite(player.duration)) player.currentTime = player.duration * event.target.valueAsNumber / 100;
    }}/>;
}
