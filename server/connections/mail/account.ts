// A mail account over IMAP and SMTP. This is the one place that decides which mail agents may see.
import { ImapFlow, type SearchObject } from "imapflow";
import nodemailer from "nodemailer";
import addressParser from "nodemailer/lib/addressparser/index.js";
import type { MailData } from "../store.ts";
import { type Mail, parseMail, people } from "./message.ts";

export type Search = {
  text?: string;
  from?: string;
  to?: string;
  subject?: string;
  since?: string;
  before?: string;
  unread?: boolean;
  starred?: boolean;
};

/** Signs in, does the work and signs out. Fails with the server's own words, which say more than ours could. */
export async function withMail<T>(data: MailData, work: (account: MailAccount) => Promise<T>): Promise<T> {
  const { host, port } = server(data.imap, 993);
  const imap = new ImapFlow({
    ...{ host, port, secure: port === 993, doSTARTTLS: port === 993 ? undefined : true }, // never unencrypted
    auth: { user: data.user, pass: data.secret },
    logger: false,
    disableAutoIdle: true,
    connectionTimeout: 20_000,
  });
  imap.on("error", () => {}); // the command it broke says so too
  try {
    await imap.connect();
    return await work(new MailAccount(data, imap));
  } catch (error) {
    const { responseText, authenticationFailed, message } = error as Error & {
      responseText?: string;
      authenticationFailed?: boolean;
    };
    if (authenticationFailed) throw new Error(`${host} refused the sign-in: ${responseText ?? message}`);
    throw responseText ? new Error(`${host} answered: ${responseText}`) : error;
  } finally {
    await imap.logout().catch(() => imap.close());
  }
}

export class MailAccount {
  readonly data: MailData;
  private readonly imap: ImapFlow;
  constructor(data: MailData, imap: ImapFlow) {
    this.data = data;
    this.imap = imap;
  }

  async folders(): Promise<string[]> {
    const all = await this.imap.list();
    return all
      .filter(({ flags }) => !flags.has("\\Noselect") && !flags.has("\\NonExistent"))
      .map((one) => one.path);
  }

  /** The folder with a job, such as \Drafts, in whatever language it is named. */
  async special(job: "\\Drafts" | "\\Sent") {
    return (await this.imap.list()).find(({ specialUse }) => specialUse === job)?.path;
  }

  /** The newest mails that match, newest first, and how many match in all. */
  async search(folder: string, wanted: Search, limit: number) {
    const { data, imap } = this;
    const open = inFolders(data, folder);
    if (!open && data.recipients.length === 0) throw outside(folder);
    const { to, since, before, unread, starred, ...words } = wanted;
    const query: SearchObject = {
      all: true,
      ...words,
      // Not the TO search: some servers only match whole addresses with it.
      ...(to && { header: { To: to } }),
      ...(since && { since }),
      ...(before && { before }),
      ...(unread && { seen: false }),
      ...(starred && { flagged: true }),
      ...(!open && {
        or: data.recipients.flatMap((who) => recipientHeaders.map((name) => ({ header: { [name]: who } }))),
      }),
    };
    return this.in(folder, async () => {
      const found = (await imap.search(query, { uid: true })) || [];
      const newest = found.slice(-limit);
      if (newest.length === 0) return { mails: [], total: 0 };
      const rows = await imap.fetchAll(
        newest,
        { envelope: true, flags: true, internalDate: true, headers: recipientHeaders },
        { uid: true },
      );
      const mails = [];
      for (const { uid, envelope, flags, internalDate, headers } of rows.sort((a, b) => b.uid - a.uid)) {
        if (!open && !toAllowed(data, (await parseMail(headers ?? Buffer.alloc(0))).recipients)) continue;
        mails.push({
          id: `${uid}@${folder}`,
          from: people(envelope?.from as Parameters<typeof people>[0]),
          subject: envelope?.subject ?? "",
          date: new Date(internalDate ?? envelope?.date ?? 0),
          state: [!flags?.has("\\Seen") && "unread", flags?.has("\\Flagged") && "starred"]
            .filter(Boolean)
            .join(", "),
        });
      }
      return { mails, total: open ? found.length : mails.length };
    });
  }

  read = (id: string) => this.open(id, { source: true });
  /** Who a mail is from and what it is about, without its text and files. */
  peek = (id: string) => this.open(id, { headers: true });

  private async open(id: string, part: { source: true } | { headers: true }): Promise<Mail> {
    const { uid, folder } = parseId(id);
    const found = await this.in(folder, () => this.imap.fetchOne(String(uid), part, { uid: true }));
    const content = found ? (found.source ?? found.headers) : undefined;
    const mail = content && (await parseMail(content));
    // The same words whether it is missing or not allowed, so that nobody can find out which.
    if (!mail || !(inFolders(this.data, folder) || toAllowed(this.data, mail.recipients)))
      throw new Error(
        `There is no mail ${id} that you may read. Ids come from search, and change when a mail moves.`,
      );
    return mail;
  }

  async move(ids: string[], to: string) {
    checkFolder(this.data, to);
    await this.change(ids, async (uids) => {
      if (!(await this.imap.messageMove(uids, to, { uid: true })))
        throw new Error(`There is no folder ${to}`);
    });
  }

  async mark(ids: string[], flag: "\\Seen" | "\\Flagged" | "\\Answered", on: boolean) {
    await this.change(ids, async (uids) => {
      const change = on ? "messageFlagsAdd" : "messageFlagsRemove";
      await this.imap[change](uids, [flag], { uid: true });
    });
  }

  /** Changes mails folder by folder, after checking that every one of them is there and allowed. */
  private async change(ids: string[], work: (uids: number[]) => Promise<void>) {
    for (const id of ids) await this.peek(id);
    for (const [folder, group] of Map.groupBy(ids.map(parseId), ({ folder }) => folder))
      await this.in(folder, () => work(group.map(({ uid }) => uid)));
  }

  async saveDraft(content: Buffer) {
    const drafts = await this.special("\\Drafts");
    if (!drafts) throw new Error("This account has no folder for drafts");
    await this.imap.append(drafts, content, ["\\Draft", "\\Seen"]);
  }

  async send(content: Buffer, to: string[]) {
    const { address, user, secret, smtp } = this.data;
    const { host, port } = server(smtp, 587);
    const transport = nodemailer.createTransport({
      ...{ host, port, secure: port === 465, requireTLS: true },
      auth: { user, pass: secret },
      connectionTimeout: 20_000,
    });
    await transport.sendMail({ envelope: { from: address, to }, raw: content });
    // Gmail keeps what it sends by itself. With others a sent mail would be nowhere to be seen.
    const sent =
      !this.imap.capabilities.has("X-GM-EXT-1") && (await this.special("\\Sent").catch(() => undefined));
    if (sent) await this.imap.append(sent, content, ["\\Seen"]).catch(() => {}); // it is sent either way
  }

  private async in<T>(folder: string, work: () => Promise<T>): Promise<T> {
    const lock = await this.imap.getMailboxLock(folder).catch(() => {
      throw new Error(`There is no folder ${folder}`);
    });
    try {
      return await work();
    } finally {
      lock.release();
    }
  }
}

const recipientHeaders = ["to", "cc", "delivered-to", "x-original-to"];

const same = (a: string, b: string) =>
  a === b || (a.toUpperCase() === "INBOX" && b.toUpperCase() === "INBOX");
const inFolders = ({ folders }: MailData, folder: string) =>
  !folders || folders.some((one) => same(one, folder));

/** Senders can write any recipient they like, but that only lets in the mail they sent themselves. */
const toAllowed = (data: MailData, recipients: string[]) =>
  data.recipients.some((allowed) =>
    recipients.some((who) => (allowed.startsWith("@") ? who.endsWith(allowed) : who === allowed)),
  );

export function checkFolder(data: MailData, folder: string) {
  if (!inFolders(data, folder)) throw outside(folder);
}

const outside = (folder: string) =>
  new Error(
    `You may not use the folder ${folder}. The user chooses folders in Cortex, under Settings, Connections.`,
  );

/** Mails are numbered within a folder, so an id says both: 12@INBOX */
function parseId(id: string) {
  const at = id.indexOf("@");
  const uid = Number(id.slice(0, at));
  if (at < 1 || !Number.isInteger(uid)) throw new Error(`"${id}" is not the id of a mail, such as 12@INBOX`);
  return { uid, folder: id.slice(at + 1) };
}

function server(address: string, usual: number) {
  const { hostname, port } = new URL(`tcp://${address}`);
  return { host: hostname, port: Number(port) || usual };
}

/** The bare addresses in fields such as "Robin <robin@example.com>, sam@example.com". */
export const addressesIn = (...fields: (string | undefined)[]) =>
  fields.flatMap((field) => addressParser(field ?? "", { flatten: true })).map(({ address }) => address);
