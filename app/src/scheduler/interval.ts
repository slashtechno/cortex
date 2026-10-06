import type { ToolDef, PermissionCheck } from "../run/toolDef.ts";

export type ToolSource = ToolDef[] | (() => Promise<ToolDef[]>);
export interface SchedulerOpts {
  tools: ToolSource;
  checkPermission?: PermissionCheck;
}

// Milliseconds between scheduler checks for due jobs and heartbeats.
export const DEFAULT_LOOP_INTERVAL_MS = 5_000;

export async function resolveTools(source: ToolSource): Promise<ToolDef[]> {
  return typeof source === "function" ? source() : source;
}

// A start/stop-able setInterval. `makeTick` runs once per start, so per-run state it
// closes over (like tick.ts's lastTickAt) is fresh each time.
export function createRepeating(makeTick: (opts: SchedulerOpts, intervalMs: number) => () => void) {
  let handle: ReturnType<typeof setInterval> | null = null;

  function stop() {
    if (handle) clearInterval(handle);
    handle = null;
  }

  function start(opts: SchedulerOpts, intervalMs = DEFAULT_LOOP_INTERVAL_MS) {
    if (handle) return;
    handle = setInterval(makeTick(opts, intervalMs), intervalMs);
  }

  return { start, stop };
}
