// One signed-in IMAP session, as the few operations the mail tools need; imapflow does the protocol.
import { isIP } from "node:net";
import { ImapFlow, type SearchObject } from "imapflow";
import { recipientsOf, type Recipients } from "./message.ts";

export type Account = { host: string; port: number; secure: boolean; user: string; pass: string /** Connect to this address instead of resolving the host again. */; address: string };
export type Folder = { path: string; specialUse: string | null };
/** `anyRecipient`: text one of To, Cc, Delivered-To or X-Original-To must contain; a first cut by the server, checked again by the caller. */
export type Query = { text?: string; from?: string; to?: string; subject?: string; since?: Date; before?: Date; unread?: boolean; starred?: boolean; anyRecipient?: string[] };
type Listed = { uid: number; date: Date | null; from: string; subject: string; seen: boolean; flagged: boolean; recipients: Recipients };

export interface MailSession {
  folders(): Promise<Folder[]>;
  /** The newest `limit` matches, newest first, and how many there are in all. */
  search(mailbox: string, q: Query, limit: number): Promise<{ total: number; listed: Listed[] }>;
  /** The raw message, or null when the folder has no such message. */
  source(mailbox: string, uid: number): Promise<Uint8Array | null>;
  append(mailbox: string, raw: Uint8Array, flags: string[]): Promise<void>;
  /** `move` and `flag` answer with the messages they changed; one that is not in the folder is left out. */
  move(mailbox: string, uids: number[], to: string): Promise<number[]>;
  flag(mailbox: string, uids: number[], add: string[], remove: string[]): Promise<number[]>;
  close(): Promise<void>;
}
export type OpenMail = (a: Account) => Promise<MailSession>;

const TIMEOUT_MS = 20_000;

/** The server's own words when it gave any, since "Command failed" says nothing. */
export const serverText = (e: unknown): string => {
  const x = e as { responseText?: string; message?: string };
  return x?.responseText || x?.message || String(e);
};

/** The part of imapflow a session uses; tests answer it as a server would. */
export type ImapClient = Pick<ImapFlow, "list" | "getMailboxLock" | "search" | "fetch" | "fetchOne" | "append" | "messageMove" | "messageFlagsAdd" | "messageFlagsRemove" | "logout" | "close">;

export const openImap: OpenMail = async (a) => {
  const c = new ImapFlow({
    host: a.address,
    port: a.port,
    secure: a.secure,
    // The certificate is checked against the name, also when connecting by address.
    ...(isIP(a.host) ? {} : { servername: a.host }),
    auth: { user: a.user, pass: a.pass },
    logger: false,
    disableAutoIdle: true,
    connectionTimeout: TIMEOUT_MS,
    greetingTimeout: TIMEOUT_MS,
    socketTimeout: TIMEOUT_MS * 3,
  });
  // An error after connect is reported by the command it broke; unhandled, it would end the process.
  c.on("error", () => {});
  try {
    await c.connect();
  } catch (e) {
    c.close();
    throw e;
  }
  return imapSession(c);
};

export function imapSession(c: ImapClient): MailSession {
  async function within<T>(mailbox: string, fn: () => Promise<T>): Promise<T> {
    const lock = await c.getMailboxLock(mailbox);
    try {
      return await fn();
    } finally {
      lock.release();
    }
  }
  const one = (uid: number) => String(uid);
  // A server answers OK to a move or a flag change on a message that is not there, so they are looked for first.
  const present = async (uids: number[]) => (await c.search({ uid: uids.join(",") }, { uid: true })) || [];

  return {
    async folders() {
      return (await c.list()).filter((m) => !m.flags.has("\\Noselect") && !m.flags.has("\\NonExistent")).map((m) => ({ path: m.path, specialUse: m.specialUse ?? null }));
    },
    search: (mailbox, q, limit) =>
      within(mailbox, async () => {
        const found = await c.search(
          {
            ...(q.text ? { text: q.text } : {}),
            ...(q.from ? { from: q.from } : {}),
            // HEADER, not TO: some servers match TO only against a whole address.
            ...(q.to ? { header: { To: q.to } } : {}),
            ...(q.subject ? { subject: q.subject } : {}),
            ...(q.since ? { since: q.since } : {}),
            ...(q.before ? { before: q.before } : {}),
            ...(q.unread ? { seen: false } : {}),
            ...(q.starred ? { flagged: true } : {}),
            // HEADER for the same reason.
            ...(q.anyRecipient?.length ? { or: q.anyRecipient.flatMap((a): SearchObject[] => ["To", "Cc", "Delivered-To", "X-Original-To"].map((h) => ({ header: { [h]: a } }))) } : {}),
            ...(Object.keys(q).length ? {} : { all: true }),
          },
          { uid: true },
        );
        const all = found || [];
        const uids = all.slice(-limit);
        const out: Listed[] = [];
        if (!uids.length) return { total: 0, listed: out };
        for await (const m of c.fetch(uids, { envelope: true, flags: true, internalDate: true, headers: ["to", "cc", "delivered-to", "x-original-to"] }, { uid: true })) {
          const f = m.envelope?.from?.[0];
          out.push({
            uid: m.uid,
            date: [m.envelope?.date, m.internalDate].find((d): d is Date => d instanceof Date) ?? null,
            from: f ? (f.name ? `${f.name} <${f.address ?? ""}>` : (f.address ?? "")) : "",
            subject: m.envelope?.subject ?? "",
            seen: !!m.flags?.has("\\Seen"),
            flagged: !!m.flags?.has("\\Flagged"),
            recipients: m.headers ? await recipientsOf(m.headers) : { to: [], delivered: [] },
          });
        }
        return { total: all.length, listed: out.sort((x, y) => y.uid - x.uid) };
      }),
    source: (mailbox, uid) =>
      within(mailbox, async () => {
        const m = await c.fetchOne(one(uid), { source: true }, { uid: true });
        return (m || null)?.source ?? null;
      }),
    async append(mailbox, raw, flags) {
      await c.append(mailbox, Buffer.from(raw), flags);
    },
    move: (mailbox, uids, to) =>
      within(mailbox, async () => {
        const there = await present(uids);
        if (there.length && !(await c.messageMove(there.join(","), to, { uid: true }))) throw new Error("The server did not move them.");
        return there;
      }),
    flag: (mailbox, uids, add, remove) =>
      within(mailbox, async () => {
        const there = await present(uids);
        if (!there.length) return [];
        const a = add.length ? await c.messageFlagsAdd(there.join(","), add, { uid: true }) : true;
        const r = remove.length ? await c.messageFlagsRemove(there.join(","), remove, { uid: true }) : true;
        if (!a || !r) throw new Error("The server did not change them.");
        return there;
      }),
    async close() {
      await c.logout().catch(() => c.close());
    },
  };
}
