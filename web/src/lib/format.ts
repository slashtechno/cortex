// Short mono measurements and one-line summaries of tool calls.
import type { ToolItem } from "@cortex/shared";

export function duration(ms: number): string {
  if (ms < 1000) return `${(ms / 1000).toFixed(1)}s`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)}s`;
  if (ms < 3_600_000) {
    const m = Math.floor(ms / 60_000);
    return `${m}m ${String(Math.round((ms % 60_000) / 1000)).padStart(2, "0")}s`;
  }
  if (ms < 86_400_000) return `${Math.floor(ms / 3_600_000)}h ${String(Math.floor((ms % 3_600_000) / 60_000)).padStart(2, "0")}m`;
  return `${Math.floor(ms / 86_400_000)}d ${Math.floor((ms % 86_400_000) / 3_600_000)}h`;
}

const str = (v: unknown) => (typeof v === "string" ? v : v === undefined ? "" : JSON.stringify(v));

/** The one thing that identifies a call: the command or the path. */
export function toolSubject(t: Pick<ToolItem, "tool" | "args">): string {
  if (t.tool === "bash") return str(t.args.command);
  if (t.tool === "agent") return str(t.args.title);
  if (t.tool === "remember" || t.tool === "post") return str(t.args.text);
  if (t.tool === "forget") return str(t.args.text ?? t.args.id);
  if (t.tool === "wake") return str(t.args.title);
  if (t.tool === "skill_write") return str(t.args.name);
  if (t.tool === "job") return [t.args.action, t.args.id].filter(Boolean).map(str).join(" ");
  if (typeof t.args.path === "string") return t.args.path;
  return str(t.args);
}

export const elapsed = (t: Pick<ToolItem, "startedAt" | "finishedAt">) => (t.startedAt && t.finishedAt ? t.finishedAt - t.startedAt : null);

export { default as bytes } from "pretty-bytes";

const RELATIVE = new Intl.RelativeTimeFormat(undefined, { numeric: "auto", style: "short" });

/** "3 min. ago", "yesterday": for timelines. */
export function ago(at: number, now = Date.now()): string {
  const s = Math.round((at - now) / 1000);
  for (const [unit, size] of [
    ["day", 86_400],
    ["hour", 3600],
    ["minute", 60],
  ] as const)
    if (Math.abs(s) >= size) return RELATIVE.format(Math.round(s / size), unit);
  return RELATIVE.format(s, "second");
}
