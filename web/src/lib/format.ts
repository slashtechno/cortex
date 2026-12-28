// Short mono measurements and one-line summaries of tool calls.
import prettyMs from "pretty-ms";
import type { ToolItem } from "@cortex/shared";

/** "450ms", "3.2s", "42s", "3m 5s", "2h 5m", "1d 3h": the two largest units. */
export const duration = (ms: number): string => prettyMs(Math.max(0, ms), { unitCount: 2, secondsDecimalDigits: ms < 10_000 ? 1 : 0 });

export const elapsed = (t: Pick<ToolItem, "startedAt" | "finishedAt">) => (t.startedAt && t.finishedAt ? t.finishedAt - t.startedAt : null);

export { default as bytes } from "pretty-bytes";

export { count, plural, toolSubject } from "@cortex/shared";

const RELATIVE = new Intl.RelativeTimeFormat("en", { numeric: "auto", style: "short" });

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

/** A thrown value as text: an error's message, else the value. */
export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
