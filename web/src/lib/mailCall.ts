// A mail connection's call that writes a message (send, draft, deliver_to_self), read from its tool name and arguments.
import { connectionTool, type ToolItem } from "@cortex/shared";

const VERBS = ["send", "draft", "deliver_to_self"] as const;
export type MailVerb = (typeof VERBS)[number];
export type MailCall = { verb: MailVerb; to?: string; cc?: string; bcc?: string; subject: string; body: string; replyTo?: string; forward?: string };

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
  const opt = (k: keyof MailCall, v: unknown) => (text(v) ? { [k]: text(v) } : {});
  return { verb, subject, body, ...opt("to", to), ...opt("cc", a.cc), ...opt("bcc", a.bcc), ...opt("replyTo", a.reply_to), ...opt("forward", a.forward) };
}
