// Milliseconds between scheduler checks for due jobs and heartbeats.
export const DEFAULT_LOOP_INTERVAL_MS = 5_000;

// A start/stop-able setInterval.
export function createRepeating(makeTick: (intervalMs: number) => () => void) {
  let handle: ReturnType<typeof setInterval> | null = null;

  function stop() {
    if (handle) clearInterval(handle);
    handle = null;
  }

  function start(intervalMs = DEFAULT_LOOP_INTERVAL_MS) {
    if (handle) return;
    handle = setInterval(makeTick(intervalMs), intervalMs);
  }

  return { start, stop };
}
