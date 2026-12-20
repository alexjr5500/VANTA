/** The first eligible Home visit may show a burst; subsequent starts are
 * at least five minutes apart, each lasting eight seconds. */
export const HOME_SNOW_INTERVAL_MS = 5 * 60 * 1000;
export const HOME_SNOW_DURATION_MS = 8000;

type SnowCycleOptions = {
  readLastBurst: () => number | null;
  recordBurst: (timestamp: number) => void;
  onVisible: (visible: boolean) => void;
  now?: () => number;
};

/** One timer, never a permanent animation loop or an overlapping burst.
 * The caller stops this cycle whenever the surface is hidden or ineligible. */
export function startHomeSnowCycle({ readLastBurst, recordBurst, onVisible, now = Date.now }: SnowCycleOptions): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const schedule = () => {
    if (stopped) return;
    const time = now();
    const last = readLastBurst();
    const elapsed = last === null || !Number.isFinite(last) ? HOME_SNOW_INTERVAL_MS : Math.max(0, time - last);
    if (elapsed < HOME_SNOW_INTERVAL_MS) {
      timer = setTimeout(schedule, HOME_SNOW_INTERVAL_MS - elapsed);
      return;
    }

    recordBurst(time);
    onVisible(true);
    timer = setTimeout(() => {
      if (stopped) return;
      onVisible(false);
      schedule();
    }, HOME_SNOW_DURATION_MS);
  };

  schedule();
  return () => {
    if (stopped) return;
    stopped = true;
    if (timer !== undefined) clearTimeout(timer);
    onVisible(false);
  };
}
