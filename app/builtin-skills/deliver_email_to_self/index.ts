import tls from "node:tls";
import net from "node:net";
import { z } from "zod";
import { getSecret } from "../../../app/src/skills/getSecret.ts";

export const REQUIRES = { secrets: ["IMAP_USER", "IMAP_PASS"] };

// ---------------------------------------------------------------------------
// Minimal IMAP APPEND client (no external deps) - the inbox-beam trick:
// write a message straight into your own mailbox, no SMTP/SPF/DKIM/DMARC.
// ---------------------------------------------------------------------------
function imapQuote(s: string): string {
  return '"' + s.replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';
}

class ImapClient {
  private socket: tls.TLSSocket | net.Socket | null = null;
  private buffer = "";
  private tag = 0;
  private pending: Array<{
    tag: string;
    resolve: (l: string[]) => void;
    reject: (e: Error) => void;
    lines: string[];
  }> = [];
  private continuations: Array<(l: string) => void> = [];

  constructor(private opts: { host: string; port: number; secure: boolean }) {}

  connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      const cb = () => resolve();
      const sock = this.opts.secure
        ? tls.connect(
            { host: this.opts.host, port: this.opts.port, servername: this.opts.host },
            cb
          )
        : net.connect({ host: this.opts.host, port: this.opts.port }, cb);
      sock.on("error", reject);
      sock.setEncoding("utf8");
      sock.on("data", (c: string) => this.onData(c));
      this.socket = sock;
    });
  }

  private onData(chunk: string) {
    this.buffer += chunk;
    let idx;
    while ((idx = this.buffer.indexOf("\r\n")) !== -1) {
      const line = this.buffer.slice(0, idx);
      this.buffer = this.buffer.slice(idx + 2);
      this.handleLine(line);
    }
  }

  private handleLine(line: string) {
    if (line.startsWith("+")) {
      const r = this.continuations.shift();
      if (r) r(line);
      return;
    }
    const m = line.match(/^A(\d+) (OK|NO|BAD)(.*)$/);
    if (m) {
      const tag = "A" + m[1];
      const i = this.pending.findIndex((p) => p.tag === tag);
      if (i !== -1) {
        const p = this.pending[i];
        this.pending.splice(i, 1);
        p.lines.push(line);
        if (m[2] === "OK") p.resolve(p.lines);
        else p.reject(new Error("IMAP " + m[2] + m[3]));
      }
    }
  }

  private command(cmd: string): Promise<string[]> {
    return new Promise((resolve, reject) => {
      const tag = "A" + ++this.tag;
      this.pending.push({ tag, resolve, reject, lines: [] });
      this.socket!.write(tag + " " + cmd + "\r\n");
    });
  }

  private waitContinuation(): Promise<string> {
    return new Promise((resolve) => this.continuations.push(resolve));
  }

  async login(user: string, pass: string) {
    await this.command(`LOGIN ${imapQuote(user)} ${imapQuote(pass)}`);
  }

  async append(mailbox: string, message: string, unread: boolean) {
    const size = Buffer.byteLength(message, "utf8");
    const flags = unread ? "" : " (\\Seen)";
    const cmd = `APPEND ${imapQuote(mailbox)}${flags} {${size}}`;
    const p = this.command(cmd);
    await this.waitContinuation();
    this.socket!.write(message + "\r\n");
    await p;
  }

  async logout() {
    try {
      await this.command("LOGOUT");
    } catch {}
    this.socket?.end();
  }
}

// ---------------------------------------------------------------------------
// Element renderer: turns a list of blocks into plain text + HTML.
//
// Element shape: { type, content?, attributes? }
//   type:       "heading-one" | "heading-two" | "heading-three" | "text" |
//               "bullet" | "numbered" | "newline" | "divider"
//   content:    text for headings / text blocks / list items
//   attributes: array of [name, value] pairs, e.g. ["link", "https://..."]
//               or ["bold", "true"]. Supported: bold, italic, code,
//               strikethrough, link.
// ---------------------------------------------------------------------------
type Attr = [string, string];

type Element = {
  type: string;
  content?: string;
  attributes?: Attr[];
};

function getAttr(attrs: Attr[] | undefined, name: string): string | undefined {
  if (!attrs) return undefined;
  const pair = attrs.find(([k]) => k === name);
  return pair ? pair[1] : undefined;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderInlineText(content: string, attrs: Attr[] | undefined): string {
  let out = content;
  if (getAttr(attrs, "bold") === "true") out = `**${out}**`;
  if (getAttr(attrs, "italic") === "true") out = `*${out}*`;
  if (getAttr(attrs, "code") === "true") out = `\`${out}\``;
  if (getAttr(attrs, "strikethrough") === "true") out = `~~${out}~~`;
  const link = getAttr(attrs, "link");
  if (link) out = `${out} (${link})`;
  return out;
}

function renderInlineHtml(content: string, attrs: Attr[] | undefined): string {
  let out = escapeHtml(content);
  if (getAttr(attrs, "code") === "true") out = `<code>${out}</code>`;
  if (getAttr(attrs, "bold") === "true") out = `<strong>${out}</strong>`;
  if (getAttr(attrs, "italic") === "true") out = `<em>${out}</em>`;
  if (getAttr(attrs, "strikethrough") === "true") out = `<s>${out}</s>`;
  const link = getAttr(attrs, "link");
  if (link) out = `<a href="${escapeHtml(link)}">${out}</a>`;
  return out;
}

function renderElements(elements: Element[]): { text: string; html: string } {
  const textLines: string[] = [];
  const htmlParts: string[] = [];

  let listStack: "bullet" | "numbered" | null = null;
  let numberedCounter = 0;

  const closeList = () => {
    if (listStack === "bullet") htmlParts.push("</ul>");
    else if (listStack === "numbered") htmlParts.push("</ol>");
    listStack = null;
  };

  for (const el of elements) {
    const content = el.content ?? "";
    switch (el.type) {
      case "heading-one":
        closeList();
        textLines.push(`# ${content}`);
        htmlParts.push(`<h1>${escapeHtml(content)}</h1>`);
        break;
      case "heading-two":
        closeList();
        textLines.push(`## ${content}`);
        htmlParts.push(`<h2>${escapeHtml(content)}</h2>`);
        break;
      case "heading-three":
        closeList();
        textLines.push(`### ${content}`);
        htmlParts.push(`<h3>${escapeHtml(content)}</h3>`);
        break;
      case "text":
        closeList();
        textLines.push(renderInlineText(content, el.attributes));
        htmlParts.push(`<p>${renderInlineHtml(content, el.attributes)}</p>`);
        break;
      case "bullet":
        if (listStack !== "bullet") {
          closeList();
          listStack = "bullet";
          htmlParts.push("<ul>");
        }
        textLines.push(`• ${renderInlineText(content, el.attributes)}`);
        htmlParts.push(`<li>${renderInlineHtml(content, el.attributes)}</li>`);
        break;
      case "numbered":
        if (listStack !== "numbered") {
          closeList();
          listStack = "numbered";
          numberedCounter = 0;
          htmlParts.push("<ol>");
        }
        numberedCounter++;
        textLines.push(`${numberedCounter}. ${renderInlineText(content, el.attributes)}`);
        htmlParts.push(`<li>${renderInlineHtml(content, el.attributes)}</li>`);
        break;
      case "newline":
        closeList();
        textLines.push("");
        htmlParts.push("<br>");
        break;
      case "divider":
        closeList();
        textLines.push("---");
        htmlParts.push("<hr>");
        break;
      default:
        closeList();
        textLines.push(content);
        htmlParts.push(`<p>${escapeHtml(content)}</p>`);
        break;
    }
  }
  closeList();

  return { text: textLines.join("\n").trim(), html: htmlParts.join("\n") };
}

// ---------------------------------------------------------------------------
// RFC 5322 message builder (UTF-8 safe, base64 body, multipart/alternative
// when both text and html are present so markdown renders in the email).
// ---------------------------------------------------------------------------
const CRLF = "\r\n";

function base64Body(content: string): string {
  const encoded = Buffer.from(content, "utf8").toString("base64");
  return (encoded.match(/.{1,76}/g) ?? [encoded]).join(CRLF);
}

function buildMessage(input: {
  from: string;
  to: string;
  subject: string;
  text: string;
  html: string;
}): string {
  const date = new Date();
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const pad = (n: number) => String(n).padStart(2, "0");
  const rfcDate =
    `${days[date.getUTCDay()]}, ${pad(date.getUTCDate())} ${months[date.getUTCMonth()]} ` +
    `${date.getUTCFullYear()} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())} +0000`;
  const domain = (input.from.match(/@([^>]+)/) || [null, "localhost"])[1];
  const messageId = `<${Date.now().toString(16)}${Math.random().toString(16).slice(2)}@${domain}>`;

  const headers = [
    `From: ${input.from}`,
    `To: ${input.to}`,
    `Subject: ${input.subject}`,
    `Date: ${rfcDate}`,
    `Message-ID: ${messageId}`,
    "MIME-Version: 1.0",
  ];

  const boundary = `inbox_beam_${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`;
  headers.push(`Content-Type: multipart/alternative; boundary="${boundary}"`);
  const body = [
    `--${boundary}`,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    base64Body(input.text),
    `--${boundary}`,
    "Content-Type: text/html; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    base64Body(input.html),
    `--${boundary}--`,
    "",
  ].join(CRLF);

  return (headers.join(CRLF) + CRLF + CRLF + body).replace(/\r\n|\r|\n/g, CRLF);
}

// ---------------------------------------------------------------------------
// Tool
// ---------------------------------------------------------------------------
export const TOOLS = [
  {
    name: "deliver_email_to_self",
    description:
      "Deliver a pretty, block-structured email straight into the user's own Gmail inbox via IMAP APPEND (no SMTP, no SPF/DKIM/DMARC). The body is described as a list of elements ({type, content?, attributes?}) and is auto-rendered into plain text + HTML (multipart/alternative). Args: subject (string): email subject. elements (array): body blocks — types: heading-one, heading-two, heading-three, text, bullet, numbered, newline, divider; text/bullet/numbered support attributes like [[\"bold\",\"true\"]] or [[\"link\",\"https://example.com\"]]. mailbox (string, optional, default INBOX): target mailbox. Requires IMAP_USER and IMAP_PASS secrets (Gmail: enable IMAP + create an app password).",
    inputSchema: z.object({
      subject: z.string().describe("Email subject."),
      elements: z
        .array(
          z.object({
            type: z
              .enum(["heading-one", "heading-two", "heading-three", "text", "bullet", "numbered", "newline", "divider"])
              .describe("Element type."),
            content: z.string().optional().describe("Text content for headings, text blocks, and list items."),
            attributes: z
              .array(z.tuple([z.string(), z.string()]))
              .optional()
              .describe("Inline formatting as [name, value] pairs: [\"bold\",\"true\"], [\"italic\",\"true\"], [\"code\",\"true\"], [\"strikethrough\",\"true\"], [\"link\",\"https://...\"]."),
          })
        )
        .describe("Body content as a list of block elements."),
      mailbox: z.string().optional().describe("Target mailbox or label. Default 'INBOX'."),
    }),
    // trust: "sandboxed", not "egress" — `to` is hardcoded to the user's own IMAP_USER (see
    // buildMessage below), never an argument the model controls, so this can only ever deliver
    // into the user's own mailbox. There's no destination for a classifier to judge; the
    // self-addressed case is exactly the classifier's own "flag: false" worked example.
    trust: "sandboxed",
    execute: async ({
      subject,
      elements,
      mailbox,
    }: {
      subject: string;
      elements: Element[];
      mailbox?: string;
    }) => {
      const user = await getSecret("IMAP_USER");
      const pass = await getSecret("IMAP_PASS");
      if (!user || !pass) {
        return "Error: IMAP_USER and IMAP_PASS must be set in Vault (Gmail: enable IMAP + create an app password).";
      }
      const host = "imap.gmail.com"; // Gmail
      const port = 993; // Gmail IMAP default
      const secure = true; // Gmail uses TLS

      const { text, html } = renderElements(elements);
      const message = buildMessage({ from: user, to: user, subject, text, html });

      const client = new ImapClient({ host, port, secure });
      await client.connect();
      try {
        await client.login(user, pass);
        await client.append(mailbox ?? "INBOX", message, true); // unread
      } finally {
        await client.logout();
      }
      return {
        ok: true,
        subject,
        deliveredTo: mailbox ?? "INBOX",
      };
    },
  },
];
