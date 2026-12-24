// Checks and tidies what a user types for a connection: its name, headers, mail folders and address patterns.
import { EVERY_MAILBOX, FieldError, badAddressPattern } from "@cortex/shared";

export class Invalid extends FieldError {}

/** Address patterns, each checked; one that is not an address or matches nearly everything is refused. */
export const cleanAddresses = (list: string[]): string[] => {
  const all = [...new Set(list.map((a) => a.trim().toLowerCase()).filter(Boolean))];
  for (const a of all) {
    const why = badAddressPattern(a);
    if (why) throw new Invalid(why);
  }
  return all;
};

/** Headers a request can carry, undefined when there are none. One without a new value keeps its saved one. */
export function cleanHeaders(given: Record<string, string>, saved: Record<string, string> = {}): Record<string, string> | undefined {
  const out: Record<string, string> = {};
  for (const [raw, typed] of Object.entries(given)) {
    const name = raw.trim();
    const value = typed.trim() || saved[name];
    if (!value) throw new Invalid(`Enter a value for the header ${name || "without a name"}.`);
    try {
      new Headers({ [name]: value });
    } catch {
      throw new Invalid(`${name || "An empty name"} cannot be sent as a header with that value.`);
    }
    out[name] = value;
  }
  return Object.keys(out).length ? out : undefined;
}

/** Choosing every folder replaces any other choice. */
export const cleanMailboxes = (list: string[]): string[] => {
  const all = [...new Set(list.map((m) => m.trim()).filter(Boolean))];
  return all.includes(EVERY_MAILBOX) ? [EVERY_MAILBOX] : all;
};
