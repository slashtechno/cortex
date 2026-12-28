// What identifies a tool call in one line, and a mail connection's call that writes a message (send, draft, deliver_to_self), read from its tool name and arguments.
import { connectionTool } from "./connectionTool.ts";
import type { ToolItem } from "./view.ts";

const VERBS = ["send", "draft", "deliver_to_self"] as const;
export type MailVerb = (typeof VERBS)[number];
export type MailCall = { verb: MailVerb; to?: string; cc?: string; bcc?: string; subject: string; body: string; replyTo?: string; forward?: string; attach?: string[] };

const text = (v: unknown) => (typeof v === "string" && v.trim() ? v : undefined);

/** Null for any other call, or one whose arguments do not have a message's shape. */
export function mailCall(t: Pick<ToolItem, "tool" | "args">): MailCall | null {
  const tool = connectionTool(t.tool)?.tool;
  const verb = VERBS.find((v) => v === tool);
  const a = t.args;
  const subject = text(a.subject);
  const body = text(a.body);
  const to = text(a.to);
  if (!verb || !subject || !body || (verb !== "deliver_to_self" && !to)) return null;
  const attach = Array.isArray(a.attach) && a.attach.length ? { attach: a.attach.map(str) } : {};
  const opt = (k: keyof MailCall, v: unknown) => (text(v) ? { [k]: text(v) } : {});
  return { verb, subject, body, ...opt("to", to), ...opt("cc", a.cc), ...opt("bcc", a.bcc), ...opt("replyTo", a.reply_to), ...opt("forward", a.forward), ...attach };
}

const str = (v: unknown) => (typeof v === "string" ? v : v === undefined ? "" : JSON.stringify(v));

/** The browser tools: Cortex's own, and the user's. */
export const isBrowserTool = (tool: string) => tool === "browser" || tool === "user_browser";

/** A browser step names what the page itself calls the element once the gate has read it; before that, the reference it acts on. */
function browserSubject(t: Pick<ToolItem, "args" | "target">): string {
  const { action, reason, url, text, key, script, path } = t.args;
  const element = t.target?.element ?? t.args.target;
  const what = reason ?? url ?? script ?? key ?? (path && element ? `${str(path)} to ${str(element)}` : element) ?? text;
  const site = t.target?.site;
  return [action, what, site && !url ? `on ${site}` : undefined].filter(Boolean).map(str).join(" ");
}

/** The one thing that identifies a call: the command, the path, or a message's recipients and subject. */
export function toolSubject(t: Pick<ToolItem, "tool" | "args" | "target">): string {
  if (t.tool === "bash") return str(t.args.command);
  const mail = mailCall(t);
  if (mail) return mail.to ? `${mail.to} · ${mail.subject}` : mail.subject;
  if (t.tool === "agent") return str(t.args.title);
  if (t.tool === "remember") return str(t.args.text);
  // Older log entries name the memory or schedule only in their arguments.
  if (t.tool === "forget" || t.tool === "schedule_edit") return str(t.target?.name ?? t.args.text ?? t.args.title ?? t.args.id);
  if (t.tool === "schedule") return str(t.args.title);
  if (t.tool === "message_task") return str(t.args.text);
  if (t.tool === "search_tasks") return str(t.args.query);
  if (t.tool === "read_task") return str(t.args.task);
  if (t.tool === "skill_write") return str(t.args.name);
  if (isBrowserTool(t.tool)) return browserSubject(t);
  if (t.tool === "job") return [t.args.action, t.args.app ?? t.args.id].filter(Boolean).map(str).join(" ");
  if (typeof t.args.path === "string") return t.args.path;
  if (Array.isArray(t.args.ids) && t.args.ids.length) return [t.args.ids.map(str).join(", "), t.args.to].filter(Boolean).map(str).join(" to ");
  // Any other tool, MCP ones included: its query, address or name, else its first text argument, before raw JSON.
  const key = NAMING.find((k) => typeof t.args[k] === "string") ?? Object.keys(t.args).find((k) => typeof t.args[k] === "string");
  return key ? str(t.args[key]) : str(t.args);
}

const NAMING = ["query", "q", "url", "title", "name"];
