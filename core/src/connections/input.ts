// Checks and tidies what a user types for a connection: its name, token header and mail folders.
import { EVERY_MAILBOX, type ConnectionInput } from "@cortex/shared";

export class Invalid extends Error {}

export const NAME = /^[a-z][a-z0-9_-]{0,23}$/;

/** The header a token is sent in; none for other sign-ins. */
export function headerFor(i: { auth: ConnectionInput["auth"]; header?: string | null }): string | null {
  const header = i.auth === "token" ? i.header?.trim() || "Authorization" : null;
  if (header && !/^[A-Za-z0-9-]{1,64}$/.test(header)) throw new Invalid("The header name takes letters, digits and -.");
  return header;
}

/** Choosing every folder replaces any other choice. */
export const cleanMailboxes = (list: string[]): string[] => {
  const all = [...new Set(list.map((m) => m.trim()).filter(Boolean))];
  return all.includes(EVERY_MAILBOX) ? [EVERY_MAILBOX] : all;
};
