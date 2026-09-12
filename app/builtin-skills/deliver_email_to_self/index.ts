import tls from "node:tls";
import net from "node:net";
import { z } from "zod";
import { getSecret, getOptionalSecret } from "../../../app/src/skills/getSecret.ts";

export const REQUIRES = {
  secrets: ["IMAP_USER", "IMAP_PASS"],
  // Only needed for a non-Gmail IMAP provider — unset defaults to Gmail's own host/port, which is
  // what the vast majority of users of this skill will actually have.
  optionalSecrets: ["IMAP_HOST", "IMAP_PORT"],
};

// ---------------------------------------------------------------------------
// Minimal IMAP APPEND client (no external deps) - the inbox-beam trick:
// write a message straight into your own mailbox, no SMTP/SPF/DKIM/DMARC.
// ---------------------------------------------------------------------------
const CONNECT_TIMEOUT_MS = 10_000;
const COMMAND_TIMEOUT_MS = 15_000;

// IMAP command injection: a quoted string escapes backslash/quote, but embedded CR/LF still
// terminates the current command line early and starts a new one on the wire — a mailbox name
// (or any other quoted arg) containing "\r\nA999 LOGOUT\r\n" would inject a second IMAP command.
// Rejected outright rather than stripped: a legitimate mailbox name never contains a raw newline,
// so seeing one means either a bug upstream or a deliberate injection attempt — either way, failing
// loudly beats silently mangling the argument into something the caller didn't intend.
export function imapQuote(s: string): string {
  if (/[\r\n]/.test(s)) {
    throw new Error("IMAP argument cannot contain a line break");
  }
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
    timer: ReturnType<typeof setTimeout>;
  }> = [];
  private continuations: Array<(l: string) => void> = [];
  // RFC 3501 §7.1.1: the server sends an untagged greeting immediately on connect, before it will
  // process any command — a previous version sent LOGIN as soon as the TCP/TLS handshake finished,
  // racing the greeting rather than waiting for it. Harmless against servers fast enough to win
  // that race every time (Gmail, in practice), but not spec-correct and not guaranteed against every
  // IMAP server.
  private greetedResolve!: () => void;
  private greeted: Promise<void> = new Promise((r) => (this.greetedResolve = r));
  private sawGreeting = false;

  constructor(private opts: { host: string; port: number; secure: boolean }) {}

  connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.socket?.destroy();
        reject(new Error(`IMAP connect to ${this.opts.host}:${this.opts.port} timed out`));
      }, CONNECT_TIMEOUT_MS);
      const cb = () => {
        clearTimeout(timer);
        resolve();
      };
      const sock = this.opts.secure
        ? tls.connect({ host: this.opts.host, port: this.opts.port, servername: this.opts.host }, cb)
        : net.connect({ host: this.opts.host, port: this.opts.port }, cb);
      sock.on("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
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
    if (!this.sawGreeting) {
      this.sawGreeting = true;
      this.greetedResolve();
      // The greeting itself is always untagged ("* OK ..." normally, "* BYE ..." if the server is
      // refusing connections) — it never matches a continuation or a tagged completion below, so
      // falling through to the same matching logic is harmless either way.
    }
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
        clearTimeout(p.timer);
        p.lines.push(line);
        if (m[2] === "OK") p.resolve(p.lines);
        else p.reject(new Error("IMAP " + m[2] + m[3]));
      }
    }
  }

  private command(cmd: string): Promise<string[]> {
    return new Promise((resolve, reject) => {
      const tag = "A" + ++this.tag;
      const timer = setTimeout(() => {
        const i = this.pending.findIndex((p) => p.tag === tag);
        if (i !== -1) this.pending.splice(i, 1);
        reject(new Error(`IMAP command "${cmd.split(" ")[0]}" timed out waiting for a response`));
      }, COMMAND_TIMEOUT_MS);
      this.pending.push({ tag, resolve, reject, lines: [], timer });
      this.socket!.write(tag + " " + cmd + "\r\n");
    });
  }

  private waitContinuation(): Promise<string> {
    return new Promise((resolve) => this.continuations.push(resolve));
  }

  async login(user: string, pass: string) {
    await this.greeted;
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
    } catch {
      // best-effort — the connection is going away regardless
    }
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

// ---------------------------------------------------------------------------
// Design language: a personal letter, not a marketing email. An "envelope" of deep ink holds a
// "paper" card — one considered accent (a muted pine teal, not the indigo/purple every SaaS
// notification defaults to), a serif display face for headings paired with a plain sans for body
// copy so the two carry distinct roles instead of one typeface doing everything.
//
// Every element carries BOTH an inline style (the baseline every client renders, including ones
// that strip <style> blocks/class names entirely — Gmail's own inbox among them for anything past
// a plain reset) AND a cx-* class hook that wrapEmailTemplate's <style> block overrides under
// `@media (prefers-color-scheme: dark)`. Neither alone is enough: inline-only never adapts to the
// reader's dark mode; class-only silently renders unstyled on a client that drops the <style> tag.
// ---------------------------------------------------------------------------
const INK = "#1b1b1f"; // envelope ground
const PAPER = "#fbf9f4"; // letter card, light mode
const PAPER_DARK = "#1e1b16"; // letter card, dark mode
const ACCENT = "#0d7a6c"; // jewel-tone pine — rich enough to carry a full masthead band, not just a hairline
const ACCENT_DARK = "#3fa89d";
const TEXT = "#2a2620";
const TEXT_DARK = "#ede8dd";
const MUTED = "#8a8375";
const MUTED_DARK = "#9a9384";
const BORDER = "#e4dfd3";
const BORDER_DARK = "#332e24";
const CODE_BG = "#efeae0";
const CODE_BG_DARK = "#2a2620";
const FONT_SERIF = `Georgia, 'Iowan Old Style', 'Palatino Linotype', 'Book Antiqua', Palatino, serif`;
const FONT_SANS = `-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif`;

function renderInlineHtml(content: string, attrs: Attr[] | undefined): string {
  let out = escapeHtml(content);
  if (getAttr(attrs, "code") === "true") {
    out = `<code class="cx-code" style="font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:0.9em;background:${CODE_BG};color:${TEXT};padding:0.15em 0.4em;border-radius:4px;">${out}</code>`;
  }
  if (getAttr(attrs, "bold") === "true") out = `<strong style="font-weight:700;">${out}</strong>`;
  if (getAttr(attrs, "italic") === "true") out = `<em>${out}</em>`;
  if (getAttr(attrs, "strikethrough") === "true") out = `<s class="cx-muted" style="color:${MUTED};">${out}</s>`;
  const link = getAttr(attrs, "link");
  if (link) {
    out = `<a href="${escapeHtml(link)}" class="cx-link" style="color:${ACCENT};text-decoration:underline;">${out}</a>`;
  }
  return out;
}

export function renderElements(elements: Element[]): { text: string; html: string } {
  const textLines: string[] = [];
  const htmlParts: string[] = [];

  let listStack: "bullet" | "numbered" | null = null;
  let numberedCounter = 0;

  const bodyText = `class="cx-text" style="color:${TEXT};font-family:${FONT_SANS};"`;
  const heading = `class="cx-text" style="color:${TEXT};font-family:${FONT_SERIF};"`;

  // Custom accent-colored markers instead of the browser's native bullet/decimal glyphs — a
  // table row per item (not a bare <li>) so the marker column stays pinned to the item's first
  // line even when the text wraps to a second. Rounded badges (border-radius) degrade to squares
  // on Outlook's desktop renderer (still Word's HTML engine, no border-radius support) — legible
  // either way, just less rounded there.
  const closeList = () => {
    if (listStack) htmlParts.push("</table>");
    listStack = null;
  };
  const openList = (kind: "bullet" | "numbered") => {
    closeList();
    listStack = kind;
    numberedCounter = 0;
    htmlParts.push(`<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;margin:0 0 22px;">`);
  };

  for (const el of elements) {
    const content = el.content ?? "";
    switch (el.type) {
      case "heading-one":
        closeList();
        textLines.push(`# ${content}`);
        htmlParts.push(
          `<h1 ${heading} style="margin:34px 0 14px;font-size:24px;line-height:1.3;font-weight:700;color:${TEXT};font-family:${FONT_SERIF};">${escapeHtml(content)}</h1>`
        );
        break;
      case "heading-two":
        closeList();
        textLines.push(`## ${content}`);
        // The section-marker motif: a short accent rule under the heading text, not a full-width
        // underline — reads as a deliberate mark, not a leftover <hr>.
        htmlParts.push(
          `<h2 ${heading} style="margin:32px 0 2px;font-size:19px;line-height:1.35;font-weight:700;color:${TEXT};font-family:${FONT_SERIF};">${escapeHtml(content)}</h2>` +
            `<div class="cx-accent-bg" style="width:28px;height:3px;background:${ACCENT};margin:0 0 14px;font-size:0;line-height:0;">&nbsp;</div>`
        );
        break;
      case "heading-three":
        closeList();
        textLines.push(`### ${content}`);
        htmlParts.push(
          `<h3 ${heading} style="margin:22px 0 8px;font-size:16px;line-height:1.4;font-weight:700;font-style:italic;color:${TEXT};font-family:${FONT_SERIF};">${escapeHtml(content)}</h3>`
        );
        break;
      case "text":
        closeList();
        textLines.push(renderInlineText(content, el.attributes));
        htmlParts.push(
          `<p ${bodyText} style="margin:0 0 16px;font-size:15px;line-height:1.65;color:${TEXT};font-family:${FONT_SANS};">${renderInlineHtml(content, el.attributes)}</p>`
        );
        break;
      case "bullet": {
        if (listStack !== "bullet") openList("bullet");
        textLines.push(`• ${renderInlineText(content, el.attributes)}`);
        htmlParts.push(
          `<tr>` +
            `<td width="20" valign="top" style="padding:6px 0 12px;">` +
            `<span class="cx-accent-bg" style="display:inline-block;width:7px;height:7px;border-radius:2px;background:${ACCENT};">&nbsp;</span>` +
            `</td>` +
            `<td ${bodyText} style="padding:0 0 12px;font-size:15px;line-height:1.65;color:${TEXT};font-family:${FONT_SANS};">${renderInlineHtml(content, el.attributes)}</td>` +
            `</tr>`
        );
        break;
      }
      case "numbered": {
        if (listStack !== "numbered") openList("numbered");
        numberedCounter++;
        textLines.push(`${numberedCounter}. ${renderInlineText(content, el.attributes)}`);
        htmlParts.push(
          `<tr>` +
            `<td width="28" valign="top" style="padding:0 0 12px;">` +
            `<span class="cx-accent-bg" style="display:inline-block;width:21px;height:21px;line-height:21px;border-radius:50%;background:${ACCENT};color:${PAPER};font-size:11px;font-weight:700;text-align:center;font-family:${FONT_SANS};">${numberedCounter}</span>` +
            `</td>` +
            `<td ${bodyText} style="padding:1px 0 12px;font-size:15px;line-height:1.65;color:${TEXT};font-family:${FONT_SANS};">${renderInlineHtml(content, el.attributes)}</td>` +
            `</tr>`
        );
        break;
      }
      case "newline":
        closeList();
        textLines.push("");
        htmlParts.push(`<div style="height:16px;line-height:16px;">&nbsp;</div>`);
        break;
      case "divider":
        closeList();
        textLines.push("---");
        // An ornamented rule, not a bare <hr> — a small accent dot at the center of the break.
        htmlParts.push(
          `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;margin:28px 0;"><tr>` +
            `<td class="cx-border" style="border-top:1px solid ${BORDER};font-size:0;line-height:0;">&nbsp;</td>` +
            `<td width="24" align="center" style="padding:0 10px;">` +
            `<span class="cx-accent-bg" style="display:inline-block;width:5px;height:5px;border-radius:50%;background:${ACCENT};">&nbsp;</span>` +
            `</td>` +
            `<td class="cx-border" style="border-top:1px solid ${BORDER};font-size:0;line-height:0;">&nbsp;</td>` +
            `</tr></table>`
        );
        break;
      default:
        closeList();
        textLines.push(content);
        htmlParts.push(
          `<p ${bodyText} style="margin:0 0 16px;font-size:15px;line-height:1.65;color:${TEXT};font-family:${FONT_SANS};">${escapeHtml(content)}</p>`
        );
        break;
    }
  }
  closeList();

  return { text: textLines.join("\n").trim(), html: htmlParts.join("\n") };
}

// Plain-text sibling of wrapEmailTemplate below — same title + timestamp-footer chrome, for a
// client that renders the text/plain part (or a user who forwards/quotes it) instead of the
// styled HTML one.
function wrapPlainTextTemplate(subject: string, bodyText: string): string {
  const timestamp = new Date().toLocaleString("en-US", { dateStyle: "long", timeStyle: "short", timeZone: "UTC" });
  return `${subject}\n${"=".repeat(subject.length)}\n\n${bodyText}\n\n---\nDelivered by Cortex · ${timestamp} UTC`;
}

// Consistent chrome around every delivered email — a subtle top accent bar, the subject rendered
// as the visual title (Gmail's own subject line duplicates it, but the body should stand on its
// own as a document, not assume the reader is looking at both at once), the rendered content, and
// a quiet footer. Table-based outer structure (not a bare centered div) — Outlook's desktop
// renderer (still Word's HTML engine, not a browser) handles table layouts far more reliably than
// CSS margin:auto centering, and this only costs a few extra wrapper tags for content that's
// otherwise all inline-styled divs/headings/lists anyway.
export function wrapEmailTemplate(subject: string, bodyHtml: string): string {
  const safeSubject = escapeHtml(subject);
  const timestamp = new Date().toLocaleString("en-US", {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: "UTC",
  });
  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="color-scheme" content="light dark">
    <meta name="supported-color-schemes" content="light dark">
    <style>
      /* Baseline above is inline (survives clients that strip <style> entirely). This block is
         the progressive enhancement for the ones that don't — Apple Mail, Gmail's own apps, and
         Outlook.com all honor prefers-color-scheme in a <style> block as of this writing. !important
         is required: it has to outrank the inline styles it's overriding, not just match them. */
      @media (prefers-color-scheme: dark) {
        .cx-envelope { background: #0e0d0b !important; }
        .cx-card { background: ${PAPER_DARK} !important; border-color: ${BORDER_DARK} !important; }
        .cx-text { color: ${TEXT_DARK} !important; }
        .cx-muted { color: ${MUTED_DARK} !important; }
        .cx-border { border-color: ${BORDER_DARK} !important; }
        .cx-code { background: ${CODE_BG_DARK} !important; color: ${TEXT_DARK} !important; }
        .cx-link { color: ${ACCENT_DARK} !important; }
        .cx-accent-bg { background: ${ACCENT_DARK} !important; }
      }
    </style>
  </head>
  <body class="cx-envelope" style="margin:0;padding:0;background:${INK};font-family:${FONT_SANS};">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="cx-envelope" style="background:${INK};padding:40px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="600" cellpadding="0" cellspacing="0" class="cx-card" style="width:600px;max-width:100%;background:${PAPER};border-radius:2px;overflow:hidden;border:1px solid ${BORDER};">
            <tr>
              <td class="cx-accent-bg" style="background:${ACCENT};padding:26px 40px 22px;">
                <p style="margin:0 0 6px;font-size:11px;line-height:1.4;letter-spacing:0.16em;text-transform:uppercase;color:rgba(255,255,255,0.72);font-family:${FONT_SANS};">Cortex</p>
                <h1 style="margin:0;font-size:25px;line-height:1.3;font-weight:700;color:#fffdf9;font-family:${FONT_SERIF};">${safeSubject}</h1>
              </td>
            </tr>
            <tr>
              <td style="padding:32px 40px 34px;">
                ${bodyHtml}
              </td>
            </tr>
            <tr>
              <td class="cx-border" style="padding:18px 40px;border-top:1px solid ${BORDER};">
                <table role="presentation" cellpadding="0" cellspacing="0"><tr>
                  <td style="padding-right:8px;">
                    <span class="cx-accent-bg" style="display:inline-block;width:6px;height:6px;border-radius:50%;background:${ACCENT};">&nbsp;</span>
                  </td>
                  <td class="cx-muted" style="font-size:11px;line-height:1.5;letter-spacing:0.06em;text-transform:uppercase;color:${MUTED};font-family:${FONT_SANS};">Delivered by Cortex &middot; ${timestamp} UTC</td>
                </tr></table>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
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

// Header injection: an embedded CR/LF in a raw header VALUE (subject is model-supplied, so this
// is directly attacker-reachable) lets extra header lines get smuggled into the message — a
// subject of "hi\r\nBcc: attacker@example.com" would inject a real Bcc header. RFC 5322 headers
// are one logical line each (folding aside, which this message builder doesn't use), so a legitimate
// subject never needs one — stripped rather than rejected outright, since unlike a mailbox name
// (imapQuote above) a model composing a long subject that happens to include a stray newline is a
// plausible, not-malicious mistake worth tolerating rather than failing the whole send over.
export function sanitizeHeaderValue(s: string): string {
  return s.replace(/[\r\n]+/g, " ");
}

function buildMessage(input: {
  from: string;
  to: string;
  subject: string;
  text: string;
  html: string;
}): string {
  const from = sanitizeHeaderValue(input.from);
  const to = sanitizeHeaderValue(input.to);
  const subject = sanitizeHeaderValue(input.subject);
  const date = new Date();
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const pad = (n: number) => String(n).padStart(2, "0");
  const rfcDate =
    `${days[date.getUTCDay()]}, ${pad(date.getUTCDate())} ${months[date.getUTCMonth()]} ` +
    `${date.getUTCFullYear()} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())} +0000`;
  const domain = (from.match(/@([^>]+)/) || [null, "localhost"])[1];
  const messageId = `<${Date.now().toString(16)}${Math.random().toString(16).slice(2)}@${domain}>`;

  const headers = [
    `From: ${from}`,
    `To: ${to}`,
    `Subject: ${subject}`,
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
      "Deliver a pretty, block-structured email straight into the user's own inbox via IMAP APPEND (no SMTP, no SPF/DKIM/DMARC). Defaults to Gmail's IMAP host — set IMAP_HOST/IMAP_PORT secrets to use a different provider. The body is described as a list of elements ({type, content?, attributes?}) and is auto-rendered into plain text + HTML (multipart/alternative). Args: subject (string): email subject. elements (array): body blocks — types: heading-one, heading-two, heading-three, text, bullet, numbered, newline, divider; text/bullet/numbered support attributes like [[\"bold\",\"true\"]] or [[\"link\",\"https://example.com\"]]. mailbox (string, optional, default INBOX): target mailbox. markAsRead (boolean, optional, default false): deliver already marked read instead of unread. Requires IMAP_USER and IMAP_PASS secrets (Gmail: enable IMAP + create an app password).",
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
      markAsRead: z.boolean().optional().describe("Deliver already marked read instead of unread. Default false."),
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
      markAsRead,
    }: {
      subject: string;
      elements: Element[];
      mailbox?: string;
      markAsRead?: boolean;
    }) => {
      const user = await getSecret("IMAP_USER");
      const pass = await getSecret("IMAP_PASS");
      if (!user || !pass) {
        return "Error: IMAP_USER and IMAP_PASS must be set in Vault (Gmail: enable IMAP + create an app password).";
      }
      const host = (await getOptionalSecret("IMAP_HOST")) || "imap.gmail.com";
      const portSecret = await getOptionalSecret("IMAP_PORT");
      const port = portSecret ? Number(portSecret) : 993;
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        return `Error: IMAP_PORT must be a valid port number, got ${JSON.stringify(portSecret)}.`;
      }
      const secure = true; // implicit TLS on connect — the vast majority of providers (Gmail included) use this on 993; STARTTLS on a plaintext port isn't supported

      const { text, html } = renderElements(elements);
      const message = buildMessage({
        from: user,
        to: user,
        subject,
        text: wrapPlainTextTemplate(subject, text),
        html: wrapEmailTemplate(subject, html),
      });

      const client = new ImapClient({ host, port, secure });
      await client.connect();
      try {
        await client.login(user, pass);
        await client.append(mailbox ?? "INBOX", message, !markAsRead);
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
