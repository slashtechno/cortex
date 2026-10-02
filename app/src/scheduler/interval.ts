import type { ToolDef, PermissionCheck } from "../run/toolDef.ts";

export type ToolSource = ToolDef[] | (() => Promise<ToolDef[]>);
export interface SchedulerOpts {
  tools: ToolSource;
  checkPermission?: PermissionCheck;
}

// Matches [agent].loop_interval_seconds in the shipped config.toml.
export const DEFAULT_LOOP_INTERVAL_MS = 5_000;

export async function resolveTools(source: ToolSource): Promise<ToolDef[]> {
  return typeof source === "function" ? source() : source;
}

// A start/stop/restart-able setInterval. `makeTick` runs once per start, so per-run state it
// closes over (like tick.ts's lastTickAt) is fresh each time.
export function createRepeating(makeTick: (opts: SchedulerOpts, intervalMs: number) => () => void) {
  let handle: ReturnType<typeof setInterval> | null = null;
  let current: { opts: SchedulerOpts; intervalMs: number } | null = null;

  function stop() {
    if (handle) clearInterval(handle);
    handle = null;
  }

  function start(opts: SchedulerOpts, intervalMs = DEFAULT_LOOP_INTERVAL_MS) {
    if (handle) return;
    current = { opts, intervalMs };
    handle = setInterval(makeTick(opts, intervalMs), intervalMs);
  }

  // No-op if never started (e.g. schedule.enabled = false).
  function restart(intervalMs?: number) {
    if (!current) return;
    const { opts, intervalMs: previous } = current;
    stop();
    start(opts, intervalMs ?? previous);
  }

  return { start, stop, restart };
}
