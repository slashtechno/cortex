// A mail connection's call that writes a message (send, draft, deliver_to_self), read from its tool name and arguments.
import type { ToolItem } from "@cortex/shared";

export type MailVerb = "send" | "draft" | "deliver_to_self";
export type MailCall = { verb: MailVerb; to?: string; cc?: string; bcc?: string; subject: string; body: string; replyTo?: string; forward?: string };

const text = (v: unknown) => (typeof v === "string" && v.trim() ? v : undefined);

/** Null for any other call, or one whose arguments do not have a message's shape. */
export function mailCall(t: Pick<ToolItem, "tool" | "args">): MailCall | null {
  const verb = /^mcp__.+__(send|draft|deliver_to_self)$/.exec(t.tool)?.[1] as MailVerb | undefined;
  const a = t.args;
  const subject = text(a.subject);
  const body = text(a.body);
  const to = text(a.to);
  if (!verb || !subject || !body || (verb !== "deliver_to_self" && !to)) return null;
  const opt = (k: keyof MailCall, v: unknown) => (text(v) ? { [k]: text(v) } : {});
  return { verb, subject, body, ...opt("to", to), ...opt("cc", a.cc), ...opt("bcc", a.bcc), ...opt("replyTo", a.reply_to), ...opt("forward", a.forward) };
}

/** Slip and staged titles. */
export const MAIL_ASK: Record<MailVerb, string> = { send: "Send this email", draft: "Save this draft", deliver_to_self: "Put this in your Inbox" };
export const MAIL_STAGED: Record<MailVerb, string> = { send: "Staged email", draft: "Staged draft", deliver_to_self: "Staged Inbox message" };

export const mailTitle = (t: Pick<ToolItem, "tool" | "args">, titles: Record<MailVerb, string>): string | undefined => {
  const m = mailCall(t);
  return m ? titles[m.verb] : undefined;
};
