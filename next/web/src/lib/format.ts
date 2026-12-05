// Short mono measurements and one-line summaries of tool calls.
import type { ToolItem } from "@cortex/shared";

export function duration(ms: number): string {
  if (ms < 1000) return `${(ms / 1000).toFixed(1)}s`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)}s`;
  const m = Math.floor(ms / 60_000);
  return `${m}m ${String(Math.round((ms % 60_000) / 1000)).padStart(2, "0")}s`;
}

const str = (v: unknown) => (typeof v === "string" ? v : v === undefined ? "" : JSON.stringify(v));

/** The one thing that identifies a call: the command or the path. */
export function toolSubject(t: Pick<ToolItem, "tool" | "args">): string {
  if (t.tool === "bash") return str(t.args.command);
  if (typeof t.args.path === "string") return t.args.path;
  return str(t.args);
}

export const elapsed = (t: Pick<ToolItem, "startedAt" | "finishedAt">) => (t.startedAt && t.finishedAt ? t.finishedAt - t.startedAt : null);
