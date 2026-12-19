// Mail providers Cortex knows the IMAP server of, and the address a mail or calendar connection is saved under.
import { EVERY_MAILBOX, type MailboxInfo } from "@cortex/shared";

/** `smtp`: the server that sends, when it is not the IMAP host with smtp. for imap. */
export type MailPreset = {
  id: string;
  label: string;
  host: string;
  smtp?: string;
  /** How to get a password that works. */
  hint: string;
  /** How to fill a folder for Cortex. */
  folders: string;
};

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
  { id: "fastmail", label: "Fastmail", host: "imap.fastmail.com", hint: "An app password with IMAP and SMTP access.", folders: RULE },
  { id: "yahoo", label: "Yahoo Mail", host: "imap.mail.yahoo.com", hint: "An app password, from your account's security page.", folders: RULE },
  {
    id: "outlook",
    label: "Outlook.com",
    host: "outlook.office365.com",
    smtp: "smtp.office365.com",
    hint: "May need Microsoft sign-in, which Cortex doesn't support yet.",
    folders: RULE,
  },
  { id: "other", label: "Other", host: "", hint: "The password your mail app uses for IMAP and SMTP.", folders: RULE },
];

/** A server typed with or without a scheme, parsed as an address. */
const serverOf = (v: string, scheme: string) => {
  const t = v.trim();
  const s = t.includes("://") ? t : `${scheme}://${t}`;
  return URL.canParse(s) ? new URL(s) : null;
};

/**
 * `host` may carry a port (993 otherwise), and `imap://` in front for a local server without TLS. An @ in the user name is encoded so the address still parses.
 * `smtp`, host with an optional port (587 otherwise), rides on the address as `?smtp=`.
 */
export function mailUrl(user: string, host: string, smtp = ""): string {
  const h = serverOf(host, "imaps");
  const send = smtp.trim() ? serverOf(smtp, "smtp") : null;
  // An address still being typed, or another scheme, makes no URL yet.
  if (!h?.hostname || (h.protocol !== "imap:" && h.protocol !== "imaps:") || (smtp.trim() && !send?.hostname)) return "";
  const plain = h.protocol === "imap:";
  return `${h.protocol}//${encodeURIComponent(user.trim())}@${h.hostname}:${h.port || (plain ? 143 : 993)}${send ? `?${new URLSearchParams({ smtp: send.host })}` : ""}`;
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

/** Folders offered one by one; a folder that holds every message is the All mail choice instead. */
export const pickable = (all: MailboxInfo[]) => all.filter((m) => !m.all);
export const isEverything = (chosen: string[]) => chosen.includes(EVERY_MAILBOX);
