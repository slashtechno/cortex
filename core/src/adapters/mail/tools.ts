// The mail tools: each one's definition beside what it does. `visible` decides which messages and folders any of them may touch.
import type { GivenFile } from "../../ports/box.ts";
import type { CallOptions, CallResult, RemoteTool } from "../../ports/connections.ts";
import { addressLiteral, count, MAIL_LINE_FIELDS, mailLine } from "@cortex/shared";
import { mailHtml, plainHtml } from "./markdown.ts";
import { compose, envelopeOf, type Parsed } from "./message.ts";
import { serverText, type MailSession } from "./session.ts";
import { idOf, Refused, type Scope, type Visible } from "./visible.ts";

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

type Args = Record<string, unknown>;
export type MailContext = {
  session: MailSession;
  visible: Visible;
  /** The account's own address. */
  me: string;
  /** An instant as the user's clock shows it. */
  clock: (at: number) => string;
  /** Sends a built message from the account, over SMTP. */
  deliver: (raw: Uint8Array, to: string[]) => Promise<void>;
  readFile?: CallOptions["readFile"];
};
type MailTool = { define: (scope: Scope) => RemoteTool; run: (c: MailContext, args: Args) => Promise<CallResult> };

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const done = (output: string): CallResult => ({ ok: true, output });

const ID = { type: "string", description: "A message id from search, such as 12@INBOX." };
const READ = { readOnly: true, inAuto: "run" } as const;
// Nothing leaves the account or is lost.
const OWN = { readOnly: false, inAuto: "run" } as const;

/** Mail to an allowed address may sit in any folder, so the folder is then free text. */
const folderField = (s: Scope) => ({ type: "string", ...(s.folders.length && !s.addresses.length ? { enum: s.folders } : {}) });
const foldersText = (s: Scope) => (s.folders.length ? `Folders: ${s.folders.join(", ")}.` : "No folder is allowed yet.");
const scopeText = (s: Scope) =>
  [s.folders.length || !s.addresses.length ? foldersText(s) : "", s.addresses.length ? `In any other folder, only mail to ${s.addresses.join(", ")}.` : ""].filter(Boolean).join(" ");

const search: MailTool = {
  define: (scope) => ({
    name: "search",
    description: `Lists messages in one mail folder, newest first, with their ids. ${scopeText(scope)}`,
    schema: {
      type: "object",
      properties: {
        mailbox: { ...folderField(scope), description: "Defaults to the first folder." },
        text: { type: "string", description: "Words anywhere in the message." },
        from: { type: "string" },
        to: { type: "string" },
        subject: { type: "string" },
        since: { type: "string", description: "On or after this date, YYYY-MM-DD." },
        before: { type: "string", description: "Before this date, YYYY-MM-DD, to reach older mail than the newest matches." },
        unread: { type: "boolean", description: "Only unread messages." },
        starred: { type: "boolean", description: "Only starred messages." },
        limit: { type: "integer", minimum: 1, maximum: MAX_LIMIT },
      },
    },
    ...READ,
  }),
  async run({ session, visible, clock }, args) {
    const { mailbox, only, shows } = await visible.searchable(str(args.mailbox));
    const since = str(args.since);
    const before = str(args.before);
    if ([since, before].some((d) => d && Number.isNaN(Date.parse(d)))) throw new Refused("since and before take a date, YYYY-MM-DD.");
    const limit = Math.min(MAX_LIMIT, Math.max(1, Number(args.limit) || DEFAULT_LIMIT));
    const text = str(args.text);
    const from = str(args.from);
    const to = str(args.to);
    const subject = str(args.subject);
    const { total, listed } = await session.search(
      mailbox,
      {
        // Outside the allowed folders the server narrows by recipient, and each result is checked again before it is listed.
        ...(only ? { anyRecipient: only.map(addressLiteral) } : {}),
        ...(text ? { text } : {}),
        ...(from ? { from } : {}),
        ...(to ? { to } : {}),
        ...(subject ? { subject } : {}),
        ...(since ? { since: new Date(since) } : {}),
        ...(before ? { before: new Date(before) } : {}),
        ...(args.unread === true ? { unread: true } : {}),
        ...(args.starred === true ? { starred: true } : {}),
      },
      limit,
    );
    const found = listed.filter((m) => shows(m.recipients));
    if (!found.length) return done(`No messages match in ${mailbox}.`);
    const lines = found.map((m) =>
      mailLine({
        id: idOf(mailbox, m.uid),
        date: m.date ? clock(m.date.getTime()) : "",
        from: m.from,
        subject: m.subject,
        state: [m.seen ? "" : "unread", m.flagged ? "starred" : ""].filter(Boolean).join(" "),
      }),
    );
    // In a folder that is not itself allowed, the count would include messages this connection may not see.
    const more = !only && total > found.length ? `, ${found.length} of ${total}` : "";
    return {
      ...done(`${mailbox}, newest first${more} (${MAIL_LINE_FIELDS}):\n${lines.join("\n")}`),
      // Each message is its own item to a schedule, keyed by its id, so only a new message counts as new.
      items: found.map((m, i) => ({ id: `id:${idOf(mailbox, m.uid)}`, text: lines[i]! })),
    };
  },
};

const read: MailTool = {
  define: () => ({
    name: "read",
    description: "Reads one message: who it is from and to, its date, subject, text and attachment names.",
    schema: { type: "object", properties: { id: ID, attachments: { type: "boolean", description: "Also save its attachments in the task's folder." } }, required: ["id"] },
    ...READ,
  }),
  async run({ visible, clock }, args) {
    const { message: m } = await visible.message(args.id);
    const head = [
      `From: ${m.from}`,
      `To: ${m.to}`,
      ...(m.cc ? [`Cc: ${m.cc}`] : []),
      `Date: ${Number.isNaN(Date.parse(m.date)) ? m.date : clock(Date.parse(m.date))}`,
      `Subject: ${m.subject}`,
      ...(m.attachments.length ? [`Attachments: ${m.attachments.map((a) => a.name ?? "(unnamed)").join(", ")}`] : []),
    ];
    return { ...done(`${head.join("\n")}\n\n${m.text}`), ...(args.attachments === true ? { files: m.attachments } : {}) };
  },
};

const BODY = { type: "string", description: "Markdown, shown formatted. An image becomes a link; attach a file to include it." };
const ATTACH = { type: "array", items: { type: "string" }, description: "Paths of files to attach, from the task's folder." };

/** What draft and send both take, checked, with the message it answers. */
async function written(tool: string, { visible, readFile }: MailContext, args: Args) {
  const to = str(args.to);
  const subject = str(args.subject);
  const text = str(args.body);
  if (!to || !subject || !text) throw new Refused(`${tool} needs to, subject and body.`);
  const cc = str(args.cc);
  const paths = args.attach ?? [];
  if (!Array.isArray(paths) || !paths.every((p) => typeof p === "string")) throw new Refused("attach takes a list of file paths.");
  if (paths.length && !readFile) throw new Refused("Files can only be attached from a task.");
  const files: GivenFile[] = [];
  // One at a time, so the reader's limit stops before the next is in memory.
  for (const p of paths) {
    files.push(
      await readFile!(p).catch((e) => {
        throw new Refused(`${p} could not be attached: ${e instanceof Error ? e.message : e}`);
      }),
    );
  }
  const parent = args.reply_to === undefined ? undefined : await visible.message(args.reply_to);
  return { parent, mail: { to, ...(cc ? { cc } : {}), subject, text, html: mailHtml(text), files, ...(parent ? { replyTo: parent.message } : {}) } };
}

const draft: MailTool = {
  define: () => ({
    name: "draft",
    description: "Saves a message to the account's Drafts folder for the user to review and send. Nothing is sent.",
    schema: {
      type: "object",
      properties: {
        to: { type: "string" },
        cc: { type: "string" },
        subject: { type: "string" },
        body: BODY,
        attach: ATTACH,
        reply_to: { ...ID, description: "The id of the message this answers." },
      },
      required: ["to", "subject", "body"],
    },
    ...OWN,
  }),
  async run(c, args) {
    const { mail } = await written("draft", c, args);
    // imapflow marks Drafts by the server's flag, or by its name in any language when the server sends none.
    const drafts = (await c.session.folders()).find((f) => f.specialUse === "\\Drafts");
    if (!drafts) throw new Refused("This account has no Drafts folder.");
    await c.session.append(drafts.path, await compose({ from: c.me, ...mail }), ["\\Draft", "\\Seen"]);
    return done(`Saved to ${drafts.path}. It is not sent; the user sends it from their mail app.`);
  },
};

/** The original under a forward, as mail apps quote it. */
const forwarded = (m: Parsed) =>
  ["---------- Forwarded message ----------", `From: ${m.from}`, `Date: ${m.date}`, `Subject: ${m.subject}`, `To: ${m.to}`, ...(m.cc ? [`Cc: ${m.cc}`] : []), "", m.text].join("\n");

const send: MailTool = {
  define: () => ({
    name: "send",
    description: "Sends a message, a reply or a forward from this account at once. Use draft when the user should finish it in their mail app.",
    schema: {
      type: "object",
      properties: {
        to: { type: "string", description: "Addresses, separated by commas." },
        cc: { type: "string" },
        bcc: { type: "string" },
        subject: { type: "string" },
        body: BODY,
        attach: ATTACH,
        reply_to: { ...ID, description: "The id of the message this answers; the reply stays in its thread." },
        forward: { ...ID, description: "The id of a message to forward; its text is quoted below the body and its attachments go along." },
      },
      required: ["to", "subject", "body"],
    },
    readOnly: false,
    inAuto: "ask",
  }),
  async run(c, args) {
    if (args.reply_to !== undefined && args.forward !== undefined) throw new Refused("send takes reply_to or forward, not both.");
    const { mail, parent } = await written("send", c, args);
    const bcc = str(args.bcc);
    const recipients = envelopeOf(mail.to, mail.cc, bcc);
    if (!recipients.length) throw new Refused("send needs at least one address in to, cc or bcc.");
    const source = args.forward === undefined ? undefined : await c.visible.message(args.forward);
    const quoted = source && forwarded(source.message);
    const whole = source && quoted ? { text: `${mail.text}\n\n${quoted}`, html: `${mail.html}<br>${plainHtml(quoted)}`, files: [...mail.files, ...source.message.attachments] } : {};
    await c.deliver(await compose({ from: c.me, ...mail, ...(bcc ? { bcc } : {}), ...whole }), recipients);
    // Marking the original answered is a courtesy; the message is already sent.
    if (parent) await c.session.flag(parent.mailbox, [parent.uid], ["\\Answered"], []).catch(() => {});
    return done(`Sent to ${recipients.join(", ")}.`);
  },
};

const deliverToSelf: MailTool = {
  define: () => ({
    name: "deliver_to_self",
    description: "Puts a message in the user's own Inbox, such as a digest or a reminder. It goes to nobody else.",
    schema: {
      type: "object",
      properties: { subject: { type: "string" }, body: { type: "string", description: "Markdown, shown formatted. An image becomes a link." } },
      required: ["subject", "body"],
    },
    ...OWN,
  }),
  async run({ session, me }, args) {
    const subject = str(args.subject);
    const text = str(args.body);
    if (!subject || !text) throw new Refused("deliver_to_self needs subject and body.");
    await session.append("INBOX", await compose({ from: me, to: me, subject, text, html: mailHtml(text) }), []);
    return done(`Delivered to ${me}'s Inbox.`);
  },
};

const IDS = { type: "array", items: { type: "string" }, minItems: 1, description: "Message ids from search, such as 12@INBOX." };

/** Changes the messages `ids` names, a folder at a time, once every one is known to be visible; says which were changed and which were not. */
async function changeEach(ids: unknown, visible: Visible, done: string, change: (mailbox: string, uids: number[]) => Promise<number[]>): Promise<CallResult> {
  if (!Array.isArray(ids) || !ids.length) throw new Refused("ids needs at least one message id from search.");
  const folders = new Map<string, Set<number>>();
  for (const id of ids) {
    const { mailbox, uid } = await visible.find(id);
    folders.set(mailbox, (folders.get(mailbox) ?? new Set()).add(uid));
  }
  const changed: string[] = [];
  const failed: string[] = [];
  for (const [mailbox, set] of folders) {
    const uids = [...set];
    try {
      const did = new Set(await change(mailbox, uids));
      for (const uid of uids) did.has(uid) ? changed.push(idOf(mailbox, uid)) : failed.push(`${idOf(mailbox, uid)}: no such message`);
    } catch (e) {
      failed.push(...uids.map((uid) => `${idOf(mailbox, uid)}: ${serverText(e)}`));
    }
  }
  const lines = [...(changed.length ? [`${count(changed.length, "message")} ${done}`] : []), ...(failed.length ? ["Not changed:", ...failed] : [])];
  return { ok: !failed.length, output: lines.join("\n") };
}

const move: MailTool = {
  define: (scope) => ({
    name: "move",
    description: `Moves messages to one of the folders. ${foldersText(scope)}`,
    schema: { type: "object", properties: { ids: IDS, to: folderField(scope) }, required: ["ids", "to"] },
    readOnly: false,
    inAuto: "review",
  }),
  async run({ session, visible }, args) {
    const name = str(args.to);
    if (!name) throw new Refused("move needs the folder to move to.");
    const to = visible.folder(name);
    return changeEach(args.ids, visible, `moved to ${to}, with new ids there.`, (mailbox, uids) => session.move(mailbox, uids, to));
  },
};

const flag: MailTool = {
  define: () => ({
    name: "flag",
    description: "Marks messages read or unread, or stars or unstars them.",
    schema: { type: "object", properties: { ids: IDS, read: { type: "boolean" }, starred: { type: "boolean" } }, required: ["ids"] },
    ...OWN,
  }),
  async run({ session, visible }, args) {
    const add: string[] = [];
    const remove: string[] = [];
    if (typeof args.read === "boolean") (args.read ? add : remove).push("\\Seen");
    if (typeof args.starred === "boolean") (args.starred ? add : remove).push("\\Flagged");
    if (!add.length && !remove.length) throw new Refused("flag needs read or starred.");
    return changeEach(args.ids, visible, "updated.", (mailbox, uids) => session.flag(mailbox, uids, add, remove));
  },
};

const TOOLS: Record<string, MailTool> = { search, read, draft, send, deliver_to_self: deliverToSelf, move, flag };

export const defineMailTools = (scope: Scope): RemoteTool[] => Object.values(TOOLS).map((t) => t.define(scope));

export function runMailTool(name: string, c: MailContext, args: Args): Promise<CallResult> {
  const tool = Object.hasOwn(TOOLS, name) ? TOOLS[name] : undefined;
  if (!tool) throw new Refused(`The mail connection has no ${name} tool.`);
  return tool.run(c, args);
}
