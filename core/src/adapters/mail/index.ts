// A mail account behind the connections port, over IMAP. It reads and changes only messages in the folders on the connection's
// allowlist, or addressed to one of its allowed addresses; that check is here, on every call, and nothing a model sends can widen it.
// `send` goes out over SMTP; the gate asks before every one (`alwaysAsks` in the port).
import { NeedsAuth, type CallResult, type ConnectionTarget, type Connections, type RemoteTool } from "../../ports/connections.ts";
import { publicAddress } from "../../net/ssrf.ts";
import { addressLiteral, addressedTo } from "@cortex/shared";
import { compose, envelopeOf, parse, type Parsed } from "./message.ts";
import { openImap, serverText, type Account, type MailSession, type OpenMail } from "./session.ts";
import { sendSmtp, type SendMail, type SmtpAccount } from "./smtp.ts";

const EVERY = "*";
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;
const SMTP_PORT = 587;

const canonical = (m: string) => (m.toUpperCase() === "INBOX" ? "INBOX" : m);

/** `imaps://user@host:993`; a user name with an @ in it is percent-encoded. Plain `imap://` is for a local address only. */
function accountOf(t: ConnectionTarget): Omit<Account, "address"> {
  const u = URL.canParse(t.url) ? new URL(t.url) : null;
  if (!u || !/^imaps?:$/.test(u.protocol) || !u.hostname || !u.username) throw new Error("A mail address reads imaps://user@host:993.");
  const secure = u.protocol === "imaps:";
  if (!secure && !t.allowHost) throw new Error("imap:// without TLS is for a local address only. Use imaps://.");
  return { host: u.hostname, port: Number(u.port) || (secure ? 993 : 143), secure, user: decodeURIComponent(u.username), pass: t.secret ?? "" };
}

/** The SMTP server: `?smtp=host:port` on the address, or the IMAP host with smtp. for imap.; port 587 unless given. */
function smtpOf(t: ConnectionTarget, imapHost: string): { host: string; port: number } | null {
  const given = new URL(t.url).searchParams.get("smtp")?.trim();
  if (given) {
    const u = URL.canParse(`smtp://${given}`) ? new URL(`smtp://${given}`) : null;
    return u?.hostname ? { host: u.hostname, port: Number(u.port) || SMTP_PORT } : null;
  }
  return /^imap\./i.test(imapHost) ? { host: imapHost.replace(/^imap\./i, "smtp."), port: SMTP_PORT } : null;
}

/** A message is named by its folder and its number there, so the folder can be checked before anything is read. */
const idOf = (mailbox: string, uid: number) => `${uid}@${mailbox}`;
/** A header as one field of a result line: a decoded newline or "|" in a sender's name or a subject cannot start a line or field of its own. */
const field = (v: string) => v.replace(/[\s|]+/g, " ").trim();
function parseId(id: unknown): { mailbox: string; uid: number } | null {
  const m = typeof id === "string" ? /^(\d+)@(.+)$/s.exec(id) : null;
  return m ? { mailbox: canonical(m[2]!), uid: Number(m[1]) } : null;
}

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const fail = (output: string): CallResult => ({ ok: false, output });

function tools(allowed: string[], addresses: string[]): RemoteTool[] {
  const none = allowed.length === 0 && addresses.length === 0;
  // Mail to an allowed address may sit in any folder, so the folder is then free text.
  const folder = { type: "string", ...(allowed.length && !addresses.length ? { enum: allowed } : {}) };
  const id = { type: "string", description: "A message id from search, such as 12@INBOX." };
  const folders = allowed.length ? `Folders: ${allowed.join(", ")}.` : "No folder is allowed yet.";
  const where = none ? folders : [allowed.length ? folders : "", addresses.length ? `In any other folder, only mail to ${addresses.join(", ")}.` : ""].filter(Boolean).join(" ");
  const read = { readOnly: true, destructive: false, openWorld: false };
  const write = { readOnly: false, destructive: false, openWorld: false };
  return [
    {
      name: "search",
      description: `Lists messages in one mail folder, newest first, with their ids. ${where}`,
      schema: {
        type: "object",
        properties: {
          mailbox: { ...folder, description: "Defaults to the first folder." },
          text: { type: "string", description: "Words anywhere in the message." },
          from: { type: "string" },
          subject: { type: "string" },
          since: { type: "string", description: "On or after this date, YYYY-MM-DD." },
          before: { type: "string", description: "Before this date, YYYY-MM-DD, to reach older mail than the newest matches." },
          unread: { type: "boolean", description: "Only unread messages." },
          limit: { type: "integer", minimum: 1, maximum: MAX_LIMIT },
        },
      },
      ...read,
    },
    { name: "read", description: "Reads one message: who it is from and to, its date, subject, text and attachment names.", schema: { type: "object", properties: { id }, required: ["id"] }, ...read },
    {
      name: "draft",
      description: "Saves a message to the account's Drafts folder for the user to review and send. Nothing is sent.",
      schema: {
        type: "object",
        properties: { to: { type: "string" }, cc: { type: "string" }, subject: { type: "string" }, body: { type: "string" }, reply_to: { ...id, description: "The id of the message this answers." } },
        required: ["to", "subject", "body"],
      },
      ...write,
    },
    {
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
          reply_to: { ...id, description: "The id of the message this answers; the reply stays in its thread." },
          forward: { ...id, description: "The id of a message to forward; its text is quoted below the body, without its attachments." },
        },
        required: ["to", "subject", "body"],
      },
      readOnly: false,
      destructive: true,
      openWorld: true,
    },
    {
      name: "deliver_to_self",
      description: "Puts a message in the user's own Inbox, such as a digest or a reminder. It goes to nobody else.",
      schema: { type: "object", properties: { subject: { type: "string" }, body: { type: "string" } }, required: ["subject", "body"] },
      ...write,
    },
    { name: "move", description: `Moves a message to one of the folders. ${folders}`, schema: { type: "object", properties: { id, to: folder }, required: ["id", "to"] }, ...write },
    {
      name: "flag",
      description: "Marks a message read or unread, or stars or unstars it.",
      schema: { type: "object", properties: { id, read: { type: "boolean" }, starred: { type: "boolean" } }, required: ["id"] },
      ...write,
    },
  ];
}

/** The original under a forward, as mail apps quote it. */
const forwarded = (m: Parsed) =>
  ["---------- Forwarded message ----------", `From: ${m.from}`, `Date: ${m.date}`, `Subject: ${m.subject}`, `To: ${m.to}`, ...(m.cc ? [`Cc: ${m.cc}`] : []), "", m.text].join("\n");

/** `open`, `send` and `resolve` are replaced in tests. */
export function mail(o: { open?: OpenMail; send?: SendMail; resolve?: (host: string) => Promise<string> } = {}): Connections {
  const open = o.open ?? openImap;
  const send = o.send ?? sendSmtp;
  const resolve = o.resolve ?? publicAddress;

  async function withSession<T>(t: ConnectionTarget, fn: (s: MailSession, a: Omit<Account, "address">) => Promise<T>, signal?: AbortSignal): Promise<T> {
    const a = accountOf(t);
    // Only the host the user allowed may be private or local; any other is connected to by its checked public address.
    const local = !!t.allowHost && t.allowHost.toLowerCase() === new URL(t.url).host.toLowerCase();
    const address = local ? undefined : await resolve(a.host);
    let s: MailSession;
    try {
      s = await open({ ...a, ...(address ? { address } : {}) });
    } catch (e) {
      throw new Error(`${a.host} said: ${serverText(e)}`);
    }
    const stop = () => void s.close();
    signal?.addEventListener("abort", stop, { once: true });
    try {
      return await fn(s, a);
    } finally {
      signal?.removeEventListener("abort", stop);
      await s.close().catch(() => {});
    }
  }

  /** The folders this connection may read and change, as the server names them. */
  async function allowedIn(t: ConnectionTarget, s: MailSession): Promise<string[]> {
    const list = t.mailboxes ?? [];
    return list.includes(EVERY) ? (await s.folders()).map((f) => f.path) : list;
  }
  const allows = (t: ConnectionTarget, mailbox: string) => {
    const list = t.mailboxes ?? [];
    return list.includes(EVERY) || list.some((m) => canonical(m) === canonical(mailbox));
  };
  const refused = (mailbox: string) => fail(`The ${mailbox} folder is outside what this connection may read. The user chooses the folders in Settings, Connections.`);
  const rules = (t: ConnectionTarget) => t.addresses ?? [];

  /** The message an id names, when this connection may see it: it is in an allowed folder, or it was addressed to an allowed address. */
  async function visible(t: ConnectionTarget, s: MailSession, id: unknown): Promise<{ mailbox: string; uid: number; raw?: Uint8Array } | CallResult> {
    const at = parseId(id);
    if (!at) return fail("That is not a message id. Use an id from search, such as 12@INBOX.");
    if (allows(t, at.mailbox)) return at;
    if (!rules(t).length) return refused(at.mailbox);
    const raw = await s.source(at.mailbox, at.uid);
    // The same answer whether the message is missing or not allowed, so an id cannot be used to probe a folder.
    if (!raw || !addressedTo(rules(t), (await parse(raw)).recipients)) return fail(`Message ${id} is outside what this connection may read.`);
    return { ...at, raw };
  }

  async function call(t: ConnectionTarget, s: MailSession, a: Omit<Account, "address">, tool: string, args: Record<string, unknown>): Promise<CallResult> {
    const me = a.user.includes("@") ? a.user : `${a.user}@${a.host.replace(/^imap\./, "")}`;
    // Every tool that takes an id checks the message first.
    const target = () => visible(t, s, args.id);
    /** A message this one answers or forwards, read once it is known to be visible. */
    const original = async (id: unknown): Promise<{ mailbox: string; uid: number; message: Parsed } | CallResult> => {
      const at = await visible(t, s, id);
      if ("ok" in at) return at;
      const raw = at.raw ?? (await s.source(at.mailbox, at.uid));
      return raw ? { mailbox: at.mailbox, uid: at.uid, message: await parse(raw) } : fail(`No message ${id}.`);
    };

    switch (tool) {
      case "search": {
        // With only addresses allowed, the folder that holds every message is the place to look.
        const everywhere = async () => (await s.folders()).find((f) => f.specialUse === "\\All")?.path ?? "INBOX";
        const mailbox = canonical(str(args.mailbox) ?? (t.mailboxes?.includes(EVERY) ? "INBOX" : (t.mailboxes?.[0] ?? (rules(t).length ? await everywhere() : ""))));
        if (!mailbox) return fail("No folder is allowed yet. The user chooses the folders in Settings, Connections.");
        const whole = allows(t, mailbox);
        if (!whole && !rules(t).length) return refused(mailbox);
        const since = str(args.since);
        const before = str(args.before);
        if ([since, before].some((d) => d && Number.isNaN(Date.parse(d)))) return fail("since and before take a date, YYYY-MM-DD.");
        const limit = Math.min(MAX_LIMIT, Math.max(1, Number(args.limit) || DEFAULT_LIMIT));
        const text = str(args.text);
        const from = str(args.from);
        const subject = str(args.subject);
        // Outside the allowed folders the server narrows by recipient, and each result is checked again here before it is listed.
        const narrow = whole ? {} : { anyRecipient: rules(t).map(addressLiteral) };
        const all = await s.search(
          mailbox,
          {
            ...narrow,
            ...(text ? { text } : {}),
            ...(from ? { from } : {}),
            ...(subject ? { subject } : {}),
            ...(since ? { since: new Date(since) } : {}),
            ...(before ? { before: new Date(before) } : {}),
            ...(args.unread === true ? { unread: true } : {}),
          },
          limit,
        );
        const found = whole ? all : all.filter((x) => addressedTo(rules(t), x.recipients));
        if (!found.length) return { ok: true, output: `No messages match in ${mailbox}.` };
        const lines = found.map((m) =>
          [
            idOf(mailbox, m.uid),
            m.date ? m.date.toISOString().slice(0, 16).replace("T", " ") : "",
            field(m.from),
            field(m.subject),
            [m.seen ? "" : "unread", m.flagged ? "starred" : ""].filter(Boolean).join(" "),
          ].join(" | "),
        );
        // Each message is its own item to a watch, keyed by its id, so only a new message counts as new.
        return {
          ok: true,
          output: `${mailbox}, newest first (id | date | from | subject | state):\n${lines.join("\n")}`,
          items: found.map((m, i) => ({ id: `id:${idOf(mailbox, m.uid)}`, text: lines[i]! })),
        };
      }
      case "read": {
        const at = await target();
        if ("ok" in at) return at;
        const raw = at.raw ?? (await s.source(at.mailbox, at.uid));
        if (!raw) return fail(`No message ${args.id}.`);
        const m = await parse(raw);
        const head = [
          `From: ${m.from}`,
          `To: ${m.to}`,
          ...(m.cc ? [`Cc: ${m.cc}`] : []),
          `Date: ${m.date}`,
          `Subject: ${m.subject}`,
          ...(m.attachments.length ? [`Attachments: ${m.attachments.join(", ")}`] : []),
        ];
        return { ok: true, output: `${head.join("\n")}\n\n${m.text}` };
      }
      case "draft": {
        const to = str(args.to);
        const subject = str(args.subject);
        const body = str(args.body);
        if (!to || !subject || !body) return fail("draft needs to, subject and body.");
        const parent = args.reply_to === undefined ? undefined : await original(args.reply_to);
        if (parent && "ok" in parent) return parent;
        // imapflow marks Drafts by the server's flag, or by its name in any language when the server sends none.
        const drafts = (await s.folders()).find((f) => f.specialUse === "\\Drafts");
        if (!drafts) return fail("This account has no Drafts folder.");
        const cc = str(args.cc);
        await s.append(drafts.path, await compose({ from: me, to, ...(cc ? { cc } : {}), subject, text: body, ...(parent ? { replyTo: parent.message } : {}) }), ["\\Draft", "\\Seen"]);
        return { ok: true, output: `Saved to ${drafts.path}. It is not sent; the user sends it from their mail app.` };
      }
      case "send": {
        const to = str(args.to);
        const subject = str(args.subject);
        const body = str(args.body);
        if (!to || !subject || !body) return fail("send needs to, subject and body.");
        if (args.reply_to !== undefined && args.forward !== undefined) return fail("send takes reply_to or forward, not both.");
        const cc = str(args.cc);
        const bcc = str(args.bcc);
        const recipients = envelopeOf(to, cc, bcc);
        if (!recipients.length) return fail("send needs at least one address in to, cc or bcc.");
        const parent = args.reply_to === undefined ? undefined : await original(args.reply_to);
        if (parent && "ok" in parent) return parent;
        const source = args.forward === undefined ? undefined : await original(args.forward);
        if (source && "ok" in source) return source;
        const server = smtpOf(t, a.host);
        if (!server) return fail(`No SMTP server is known for ${a.host}. Remove this connection and add it again with its SMTP server.`);
        // As with IMAP: only the host the user allowed may be private or local.
        const local = !!t.allowHost && new URL(`smtp://${t.allowHost}`).hostname.toLowerCase() === server.host.toLowerCase();
        const address = local ? undefined : await resolve(server.host);
        const account: SmtpAccount = { ...server, secure: server.port === 465, plain: local && !a.secure, user: a.user, pass: a.pass, ...(address ? { address } : {}) };
        const text = source ? `${body}\n\n${forwarded(source.message)}` : body;
        const raw = await compose({ from: me, to, ...(cc ? { cc } : {}), ...(bcc ? { bcc } : {}), subject, text, ...(parent ? { replyTo: parent.message } : {}) });
        try {
          await send(account, raw, { from: me, to: recipients });
        } catch (e) {
          return fail(`${server.host} said: ${serverText(e)}`);
        }
        // Marking the original answered is a courtesy; the message is already sent.
        if (parent) await s.flag(parent.mailbox, parent.uid, ["\\Answered"], []).catch(() => {});
        return { ok: true, output: `Sent to ${recipients.join(", ")}.` };
      }
      case "deliver_to_self": {
        const subject = str(args.subject);
        const body = str(args.body);
        if (!subject || !body) return fail("deliver_to_self needs subject and body.");
        await s.append("INBOX", await compose({ from: me, to: me, subject, text: body }), []);
        return { ok: true, output: `Delivered to ${me}'s Inbox.` };
      }
      case "move": {
        const at = await target();
        if ("ok" in at) return at;
        const to = str(args.to);
        if (!to) return fail("move needs the folder to move to.");
        if (!allows(t, to)) return refused(to);
        return (await s.move(at.mailbox, at.uid, canonical(to))) ? { ok: true, output: `Moved ${args.id} to ${canonical(to)}. It has a new id there.` } : fail(`No message ${args.id}.`);
      }
      case "flag": {
        const at = await target();
        if ("ok" in at) return at;
        const add: string[] = [];
        const remove: string[] = [];
        if (typeof args.read === "boolean") (args.read ? add : remove).push("\\Seen");
        if (typeof args.starred === "boolean") (args.starred ? add : remove).push("\\Flagged");
        if (!add.length && !remove.length) return fail("flag needs read or starred.");
        return (await s.flag(at.mailbox, at.uid, add, remove)) ? { ok: true, output: `Updated ${args.id}.` } : fail(`No message ${args.id}.`);
      }
      default:
        return fail(`The mail connection has no ${tool} tool.`);
    }
  }

  return {
    listTools: (t, signal) => withSession(t, async (s) => tools(await allowedIn(t, s), rules(t)), signal),
    call: (t, tool, args, signal) =>
      withSession(
        t,
        async (s, a) => {
          try {
            return await call(t, s, a, tool, args);
          } catch (e) {
            return fail(`${a.host} said: ${serverText(e)}`);
          }
        },
        signal,
      ),
    mailboxes: (t, signal) => withSession(t, async (s) => (await s.folders()).map((f) => ({ path: f.path, all: f.specialUse === "\\All" })), signal),
    authorize: async () => {
      throw new NeedsAuth("A mail connection signs in with an app password.");
    },
    finishAuthorize: async () => {
      throw new NeedsAuth("A mail connection signs in with an app password.");
    },
  };
}
