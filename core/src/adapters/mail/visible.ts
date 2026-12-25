// Which messages a mail connection may see: those in a folder on its allowlist, or addressed to one of its allowed addresses.
// Every tool that takes a folder or an id goes through here, and nothing a model sends can widen it.
import type { ConnectionTarget } from "../../ports/connections.ts";
import { addressedTo, EVERY_MAILBOX as EVERY, type Recipients } from "@cortex/shared";
import { parse, type Parsed } from "./message.ts";
import type { MailSession } from "./session.ts";

/** A call that cannot be done, with the reason the model reads. */
export class Refused extends Error {}

const canonical = (m: string) => (m.toUpperCase() === "INBOX" ? "INBOX" : m);

/** A message is named by its folder and its number there, so the folder can be checked before anything is read. */
export const idOf = (mailbox: string, uid: number) => `${uid}@${mailbox}`;
function parseId(id: unknown): Place | null {
  const m = typeof id === "string" ? /^(\d+)@(.+)$/s.exec(id) : null;
  return m ? { mailbox: canonical(m[2]!), uid: Number(m[1]) } : null;
}

export type Place = { mailbox: string; uid: number };
export type Visible = ReturnType<typeof visibleTo>;

export function visibleTo(t: Pick<ConnectionTarget, "mailboxes" | "addresses">, s: MailSession) {
  const mailboxes = t.mailboxes ?? [];
  const addresses = t.addresses ?? [];
  const every = mailboxes.includes(EVERY);
  const allows = (mailbox: string) => every || mailboxes.some((m) => canonical(m) === mailbox);
  const outside = (mailbox: string) => new Refused(`The ${mailbox} folder is outside what this connection may read. The user chooses the folders in Settings, Connections.`);

  /** Where the message an id names is, with its source when checking its recipients read it. */
  async function find(id: unknown): Promise<Place & { raw?: Uint8Array }> {
    const at = parseId(id);
    if (!at) throw new Refused("That is not a message id. Use an id from search, such as 12@INBOX.");
    if (allows(at.mailbox)) return at;
    if (!addresses.length) throw outside(at.mailbox);
    const raw = await s.source(at.mailbox, at.uid);
    // The same answer whether the message is missing or not allowed, so an id cannot be used to probe a folder.
    if (!raw || !addressedTo(addresses, (await parse(raw)).recipients)) throw new Refused(`Message ${id} is outside what this connection may read.`);
    return { ...at, raw };
  }

  /** The folder to search when none is named; with only addresses allowed, the one that holds every message. */
  async function firstFolder(): Promise<string> {
    if (every) return "INBOX";
    if (mailboxes[0]) return mailboxes[0];
    if (!addresses.length) throw new Refused("No folder is allowed yet. The user chooses the folders in Settings, Connections.");
    return (await s.folders()).find((f) => f.specialUse === "\\All")?.path ?? "INBOX";
  }

  return {
    find,

    /** A message to read, answer or forward. */
    async message(id: unknown): Promise<Place & { message: Parsed }> {
      const { mailbox, uid, raw = await s.source(mailbox, uid) } = await find(id);
      if (!raw) throw new Refused(`No message ${id}.`);
      return { mailbox, uid, message: await parse(raw) };
    },

    /** A folder a message may be moved to. */
    folder(name: string): string {
      const mailbox = canonical(name);
      if (!allows(mailbox)) throw outside(mailbox);
      return mailbox;
    },

    /** A folder to search. `only`: the addresses its messages must be sent to, in a folder that is not itself allowed; `shows` checks each. */
    async searchable(name?: string): Promise<{ mailbox: string; only?: string[]; shows: (r: Recipients) => boolean }> {
      const mailbox = canonical(name ?? (await firstFolder()));
      if (allows(mailbox)) return { mailbox, shows: () => true };
      if (!addresses.length) throw outside(mailbox);
      return { mailbox, only: addresses, shows: (r) => addressedTo(addresses, r) };
    },
  };
}

/** The folders and addresses as a tool's description names them. */
export async function scopeOf(t: Pick<ConnectionTarget, "mailboxes" | "addresses">, s: MailSession): Promise<Scope> {
  const list = t.mailboxes ?? [];
  return { folders: list.includes(EVERY) ? (await s.folders()).map((f) => f.path) : list, addresses: t.addresses ?? [] };
}
export type Scope = { folders: string[]; addresses: string[] };
