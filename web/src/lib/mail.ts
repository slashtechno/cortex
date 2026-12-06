// Mail providers Cortex knows the IMAP server of, and the address a mail or calendar connection is saved under.
import { EVERY_MAILBOX, type MailboxInfo } from "@cortex/shared";

export type MailPreset = { id: string; label: string; host: string /** How to get a password that works. */; hint: string /** How to fill a folder for Cortex. */; folders: string };

const RULE = "Make a folder and a rule that files mail into it.";
export const MAIL_PRESETS: MailPreset[] = [
  {
    id: "gmail",
    label: "Gmail",
    host: "imap.gmail.com",
    hint: "An app password, from myaccount.google.com/apppasswords.",
    folders: "Make a label, then a filter that applies it (e.g. to: you+cortex@gmail.com).",
  },
  { id: "icloud", label: "iCloud Mail", host: "imap.mail.me.com", hint: "An app-specific password, from account.apple.com.", folders: RULE },
  { id: "fastmail", label: "Fastmail", host: "imap.fastmail.com", hint: "An app password with IMAP access.", folders: RULE },
  { id: "yahoo", label: "Yahoo Mail", host: "imap.mail.yahoo.com", hint: "An app password, from your account's security page.", folders: RULE },
  { id: "outlook", label: "Outlook.com", host: "outlook.office365.com", hint: "May need Microsoft sign-in, which Cortex doesn't support yet.", folders: RULE },
  { id: "other", label: "Other", host: "", hint: "The password your mail app uses for IMAP.", folders: RULE },
];

/** `host` may carry a port (993 otherwise), and `imap://` in front for a local server without TLS. An @ in the user name is encoded so the address still parses. */
export function mailUrl(user: string, host: string): string {
  const plain = /^imap:\/\//i.test(host.trim());
  const [name, port] = host
    .trim()
    .replace(/^imaps?:\/\//i, "")
    .split(":") as [string, string | undefined];
  return `${plain ? "imap" : "imaps"}://${encodeURIComponent(user.trim())}@${name}:${port || (plain ? 143 : 993)}`;
}

/** The account and server of a saved mail connection, for showing. */
export function mailAccount(url: string): { user: string; host: string } {
  const u = URL.canParse(url) ? new URL(url) : null;
  return u ? { user: decodeURIComponent(u.username), host: u.hostname } : { user: "", host: url };
}

/** A calendar link is saved as webcal(s)://, which is how the same link is told from an MCP server's. */
export const calendarUrl = (link: string) => link.trim().replace(/^http/i, "webcal");

/** The folders to tick at first: one named Cortex, when the account has it. */
export const firstChoice = (all: MailboxInfo[]): string[] => all.filter((m) => m.path.toLowerCase() === "cortex").map((m) => m.path);

/** Folders offered one by one; a folder that holds every message is the Everything choice instead. */
export const pickable = (all: MailboxInfo[]) => all.filter((m) => !m.all);
export const isEverything = (chosen: string[]) => chosen.includes(EVERY_MAILBOX);
