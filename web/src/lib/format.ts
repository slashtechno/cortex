// Short mono measurements and one-line summaries of tool calls.
import prettyMs from "pretty-ms";
import type { ToolItem } from "@cortex/shared";
import { mailCall } from "./mailCall.ts";

/** "450ms", "3.2s", "42s", "3m 5s", "2h 5m", "1d 3h": the two largest units. */
export const duration = (ms: number): string => prettyMs(Math.max(0, ms), { unitCount: 2, secondsDecimalDigits: ms < 10_000 ? 1 : 0 });

const str = (v: unknown) => (typeof v === "string" ? v : v === undefined ? "" : JSON.stringify(v));

/** The one thing that identifies a call: the command, the path, or a message's recipients and subject. */
export function toolSubject(t: Pick<ToolItem, "tool" | "args">): string {
  if (t.tool === "bash") return str(t.args.command);
  const mail = mailCall(t);
  if (mail) return mail.to ? `${mail.to} · ${mail.subject}` : mail.subject;
  if (t.tool === "agent") return str(t.args.title);
  if (t.tool === "remember") return str(t.args.text);
  if (t.tool === "forget") return str(t.args.text ?? t.args.id);
  if (t.tool === "schedule") return str(t.args.title);
  if (t.tool === "message_task") return str(t.args.text);
  if (t.tool === "search_tasks") return str(t.args.query);
  if (t.tool === "read_task") return str(t.args.task);
  if (t.tool === "skill_write") return str(t.args.name);
  if (t.tool === "browser") return [t.args.action, t.args.reason ?? t.args.url ?? (t.args.label ? `"${str(t.args.label)}"` : t.args.target) ?? t.args.key].filter(Boolean).map(str).join(" ");
  if (t.tool === "job") return [t.args.action, t.args.id].filter(Boolean).map(str).join(" ");
  if (typeof t.args.path === "string") return t.args.path;
  // Any other tool, MCP ones included: its query, address or name, else its first text argument, before raw JSON.
  const key = NAMING.find((k) => typeof t.args[k] === "string") ?? Object.keys(t.args).find((k) => typeof t.args[k] === "string");
  return key ? str(t.args[key]) : str(t.args);
}

const NAMING = ["query", "q", "url", "title", "name"];

export const elapsed = (t: Pick<ToolItem, "startedAt" | "finishedAt">) => (t.startedAt && t.finishedAt ? t.finishedAt - t.startedAt : null);

export { default as bytes } from "pretty-bytes";

export { count } from "@cortex/shared";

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

/** A thrown value as text: an error's message, else the value. */
export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
