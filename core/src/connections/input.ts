// Checks and tidies what a user types for a connection: its name, token header, mail folders and address patterns.
import { EVERY_MAILBOX, FieldError, TOKEN_HEADER, badAddressPattern, type ConnectionInput } from "@cortex/shared";

export class Invalid extends FieldError {}

export const NAME = /^[a-z][a-z0-9_-]{0,23}$/;

/** Address patterns, each checked; one that is not an address or matches nearly everything is refused. */
export const cleanAddresses = (list: string[]): string[] => {
  const all = [...new Set(list.map((a) => a.trim().toLowerCase()).filter(Boolean))];
  for (const a of all) {
    const why = badAddressPattern(a);
    if (why) throw new Invalid(why);
  }
  return all;
};

/** The header a token is sent in; none for other sign-ins. */
export function headerFor(i: { auth: ConnectionInput["auth"]; header?: string | null }): string | null {
  const header = i.auth === "token" ? i.header?.trim() || TOKEN_HEADER : null;
  if (header && !/^[A-Za-z0-9-]{1,64}$/.test(header)) throw new Invalid("The header name takes letters, digits and -.");
  return header;
}

/** Choosing every folder replaces any other choice. */
export const cleanMailboxes = (list: string[]): string[] => {
  const all = [...new Set(list.map((m) => m.trim()).filter(Boolean))];
  return all.includes(EVERY_MAILBOX) ? [EVERY_MAILBOX] : all;
};
