// One signed-in IMAP session, as the few operations the mail tools need; imapflow does the protocol.
import { isIP } from "node:net";
import { ImapFlow, type SearchObject } from "imapflow";
import { recipientsOf, type Recipients } from "./message.ts";

export type Account = { host: string; port: number; secure: boolean; user: string; pass: string /** Connect to this address instead of resolving the host again. */; address?: string };
export type Folder = { path: string; specialUse: string | null };
/** `anyRecipient`: text one of To, Cc, Delivered-To or X-Original-To must contain; a first cut by the server, checked again by the caller. */
export type Query = { text?: string; from?: string; subject?: string; since?: Date; unread?: boolean; anyRecipient?: string[] };
export type Listed = { uid: number; date: Date | null; from: string; subject: string; seen: boolean; flagged: boolean; recipients: Recipients };

export interface MailSession {
  folders(): Promise<Folder[]>;
  /** The newest `limit` matches, newest first. */
  search(mailbox: string, q: Query, limit: number): Promise<Listed[]>;
  /** The raw message, or null when the folder has no such message. */
  source(mailbox: string, uid: number): Promise<Uint8Array | null>;
  append(mailbox: string, raw: Uint8Array, flags: string[]): Promise<void>;
  move(mailbox: string, uid: number, to: string): Promise<boolean>;
  flag(mailbox: string, uid: number, add: string[], remove: string[]): Promise<boolean>;
  close(): Promise<void>;
}
export type OpenMail = (a: Account) => Promise<MailSession>;

const TIMEOUT_MS = 20_000;

/** The server's own words when it gave any, since "Command failed" says nothing. */
export const serverText = (e: unknown): string => {
  const x = e as { responseText?: string; message?: string };
  return x?.responseText || x?.message || String(e);
};

export const openImap: OpenMail = async (a) => {
  const c = new ImapFlow({
    host: a.address ?? a.host,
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

  async function within<T>(mailbox: string, fn: () => Promise<T>): Promise<T> {
    const lock = await c.getMailboxLock(mailbox);
    try {
      return await fn();
    } finally {
      lock.release();
    }
  }
  const one = (uid: number) => String(uid);

  return {
    async folders() {
      return (await c.list()).filter((m) => !m.flags.has("\\Noselect")).map((m) => ({ path: m.path, specialUse: m.specialUse ?? null }));
    },
    search: (mailbox, q, limit) =>
      within(mailbox, async () => {
        const found = await c.search(
          {
            ...(q.text ? { text: q.text } : {}),
            ...(q.from ? { from: q.from } : {}),
            ...(q.subject ? { subject: q.subject } : {}),
            ...(q.since ? { since: q.since } : {}),
            ...(q.unread ? { seen: false } : {}),
            // HEADER, not TO or CC: every server matches part of a header, but some match TO only against a whole address.
            ...(q.anyRecipient?.length ? { or: q.anyRecipient.flatMap((a): SearchObject[] => ["To", "Cc", "Delivered-To", "X-Original-To"].map((h) => ({ header: { [h]: a } }))) } : {}),
            ...(Object.keys(q).length ? {} : { all: true }),
          },
          { uid: true },
        );
        const uids = (found || []).slice(-limit);
        const out: Listed[] = [];
        if (!uids.length) return out;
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
        return out.sort((x, y) => y.uid - x.uid);
      }),
    source: (mailbox, uid) =>
      within(mailbox, async () => {
        const m = await c.fetchOne(one(uid), { source: true }, { uid: true });
        return (m || null)?.source ?? null;
      }),
    async append(mailbox, raw, flags) {
      await c.append(mailbox, Buffer.from(raw), flags);
    },
    move: (mailbox, uid, to) => within(mailbox, async () => !!(await c.messageMove(one(uid), to, { uid: true }))),
    flag: (mailbox, uid, add, remove) =>
      within(mailbox, async () => {
        const a = add.length ? await c.messageFlagsAdd(one(uid), add, { uid: true }) : true;
        const r = remove.length ? await c.messageFlagsRemove(one(uid), remove, { uid: true }) : true;
        return a && r;
      }),
    async close() {
      await c.logout().catch(() => c.close());
    },
  };
};
