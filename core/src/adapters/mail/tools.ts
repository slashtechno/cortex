// The mail tools: each one's definition beside what it does. `visible` decides which messages and folders any of them may touch.
import type { CallResult, RemoteTool } from "../../ports/connections.ts";
import { addressLiteral, MAIL_LINE_FIELDS, mailLine } from "@cortex/shared";
import { compose, envelopeOf, type Parsed } from "./message.ts";
import type { MailSession } from "./session.ts";
import { idOf, Refused, type Scope, type Visible } from "./visible.ts";

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

type Args = Record<string, unknown>;
export type MailContext = {
  session: MailSession;
  visible: Visible;
  /** The account's own address. */
  me: string;
  /** Sends a built message from the account, over SMTP. */
  deliver: (raw: Uint8Array, to: string[]) => Promise<void>;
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
        subject: { type: "string" },
        since: { type: "string", description: "On or after this date, YYYY-MM-DD." },
        before: { type: "string", description: "Before this date, YYYY-MM-DD, to reach older mail than the newest matches." },
        unread: { type: "boolean", description: "Only unread messages." },
        limit: { type: "integer", minimum: 1, maximum: MAX_LIMIT },
      },
    },
    ...READ,
  }),
  async run({ session, visible }, args) {
    const { mailbox, only, shows } = await visible.searchable(str(args.mailbox));
    const since = str(args.since);
    const before = str(args.before);
    if ([since, before].some((d) => d && Number.isNaN(Date.parse(d)))) throw new Refused("since and before take a date, YYYY-MM-DD.");
    const limit = Math.min(MAX_LIMIT, Math.max(1, Number(args.limit) || DEFAULT_LIMIT));
    const text = str(args.text);
    const from = str(args.from);
    const subject = str(args.subject);
    const all = await session.search(
      mailbox,
      {
        // Outside the allowed folders the server narrows by recipient, and each result is checked again before it is listed.
        ...(only ? { anyRecipient: only.map(addressLiteral) } : {}),
        ...(text ? { text } : {}),
        ...(from ? { from } : {}),
        ...(subject ? { subject } : {}),
        ...(since ? { since: new Date(since) } : {}),
        ...(before ? { before: new Date(before) } : {}),
        ...(args.unread === true ? { unread: true } : {}),
      },
      limit,
    );
    const found = all.filter((m) => shows(m.recipients));
    if (!found.length) return done(`No messages match in ${mailbox}.`);
    const lines = found.map((m) =>
      mailLine({
        id: idOf(mailbox, m.uid),
        date: m.date ? m.date.toISOString().slice(0, 16).replace("T", " ") : "",
        from: m.from,
        subject: m.subject,
        state: [m.seen ? "" : "unread", m.flagged ? "starred" : ""].filter(Boolean).join(" "),
      }),
    );
    return {
      ...done(`${mailbox}, newest first (${MAIL_LINE_FIELDS}):\n${lines.join("\n")}`),
      // Each message is its own item to a schedule, keyed by its id, so only a new message counts as new.
      items: found.map((m, i) => ({ id: `id:${idOf(mailbox, m.uid)}`, text: lines[i]! })),
    };
  },
};

const read: MailTool = {
  define: () => ({
    name: "read",
    description: "Reads one message: who it is from and to, its date, subject, text and attachment names.",
    schema: { type: "object", properties: { id: ID }, required: ["id"] },
    ...READ,
  }),
  async run({ visible }, args) {
    const { message: m } = await visible.message(args.id);
    const head = [
      `From: ${m.from}`,
      `To: ${m.to}`,
      ...(m.cc ? [`Cc: ${m.cc}`] : []),
      `Date: ${m.date}`,
      `Subject: ${m.subject}`,
      ...(m.attachments.length ? [`Attachments: ${m.attachments.join(", ")}`] : []),
    ];
    return done(`${head.join("\n")}\n\n${m.text}`);
  },
};

/** What draft and send both take, checked, with the message it answers. */
async function written(tool: string, { visible }: MailContext, args: Args) {
  const to = str(args.to);
  const subject = str(args.subject);
  const text = str(args.body);
  if (!to || !subject || !text) throw new Refused(`${tool} needs to, subject and body.`);
  const cc = str(args.cc);
  const parent = args.reply_to === undefined ? undefined : await visible.message(args.reply_to);
  return { parent, mail: { to, ...(cc ? { cc } : {}), subject, text, ...(parent ? { replyTo: parent.message } : {}) } };
}

const draft: MailTool = {
  define: () => ({
    name: "draft",
    description: "Saves a message to the account's Drafts folder for the user to review and send. Nothing is sent.",
    schema: {
      type: "object",
      properties: { to: { type: "string" }, cc: { type: "string" }, subject: { type: "string" }, body: { type: "string" }, reply_to: { ...ID, description: "The id of the message this answers." } },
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
        body: { type: "string" },
        reply_to: { ...ID, description: "The id of the message this answers; the reply stays in its thread." },
        forward: { ...ID, description: "The id of a message to forward; its text is quoted below the body, without its attachments." },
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
    const text = source ? `${mail.text}\n\n${forwarded(source.message)}` : mail.text;
    await c.deliver(await compose({ from: c.me, ...mail, ...(bcc ? { bcc } : {}), text }), recipients);
    // Marking the original answered is a courtesy; the message is already sent.
    if (parent) await c.session.flag(parent.mailbox, parent.uid, ["\\Answered"], []).catch(() => {});
    return done(`Sent to ${recipients.join(", ")}.`);
  },
};

const deliverToSelf: MailTool = {
  define: () => ({
    name: "deliver_to_self",
    description: "Puts a message in the user's own Inbox, such as a digest or a reminder. It goes to nobody else.",
    schema: { type: "object", properties: { subject: { type: "string" }, body: { type: "string" } }, required: ["subject", "body"] },
    ...OWN,
  }),
  async run({ session, me }, args) {
    const subject = str(args.subject);
    const text = str(args.body);
    if (!subject || !text) throw new Refused("deliver_to_self needs subject and body.");
    await session.append("INBOX", await compose({ from: me, to: me, subject, text }), []);
    return done(`Delivered to ${me}'s Inbox.`);
  },
};

const move: MailTool = {
  define: (scope) => ({
    name: "move",
    description: `Moves a message to one of the folders. ${foldersText(scope)}`,
    schema: { type: "object", properties: { id: ID, to: folderField(scope) }, required: ["id", "to"] },
    readOnly: false,
    inAuto: "review",
  }),
  async run({ session, visible }, args) {
    const at = await visible.find(args.id);
    const name = str(args.to);
    if (!name) throw new Refused("move needs the folder to move to.");
    const to = visible.folder(name);
    if (!(await session.move(at.mailbox, at.uid, to))) throw new Refused(`No message ${args.id}.`);
    return done(`Moved ${args.id} to ${to}. It has a new id there.`);
  },
};

const flag: MailTool = {
  define: () => ({
    name: "flag",
    description: "Marks a message read or unread, or stars or unstars it.",
    schema: { type: "object", properties: { id: ID, read: { type: "boolean" }, starred: { type: "boolean" } }, required: ["id"] },
    ...OWN,
  }),
  async run({ session, visible }, args) {
    const at = await visible.find(args.id);
    const add: string[] = [];
    const remove: string[] = [];
    if (typeof args.read === "boolean") (args.read ? add : remove).push("\\Seen");
    if (typeof args.starred === "boolean") (args.starred ? add : remove).push("\\Flagged");
    if (!add.length && !remove.length) throw new Refused("flag needs read or starred.");
    if (!(await session.flag(at.mailbox, at.uid, add, remove))) throw new Refused(`No message ${args.id}.`);
    return done(`Updated ${args.id}.`);
  },
};

const TOOLS: Record<string, MailTool> = { search, read, draft, send, deliver_to_self: deliverToSelf, move, flag };

export const defineMailTools = (scope: Scope): RemoteTool[] => Object.values(TOOLS).map((t) => t.define(scope));

export function runMailTool(name: string, c: MailContext, args: Args): Promise<CallResult> {
  const tool = Object.hasOwn(TOOLS, name) ? TOOLS[name] : undefined;
  if (!tool) throw new Refused(`The mail connection has no ${name} tool.`);
  return tool.run(c, args);
}
