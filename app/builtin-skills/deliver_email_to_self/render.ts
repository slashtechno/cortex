// Turns a list of block elements into a plain-text body and a styled HTML body.
// Element: { type, content?, attributes? } with attributes as [name, value] pairs
// (bold, italic, code, strikethrough, link).
export type Attr = [string, string];

export type Element = {
  type: string;
  content?: string;
  attributes?: Attr[];
};

// Names models reach for that aren't canonical types, so a near-miss renders instead of failing the call.
export const ELEMENT_ALIASES: Record<string, string> = { list: "bullet", heading: "heading-two" };

function getAttr(attrs: Attr[] | undefined, name: string): string | undefined {
  return attrs?.find(([k]) => k === name)?.[1];
}

// Only these schemes become links; anything else (javascript:, data:) is rendered as plain text.
function safeLink(attrs: Attr[] | undefined): string | undefined {
  const link = getAttr(attrs, "link");
  return link && /^(https?:|mailto:)/i.test(link) ? link : undefined;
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
  const link = safeLink(attrs);
  if (link) out = `${out} (${link})`;
  return out;
}

// Palette. Every element carries an inline style (works in clients that strip <style>) and a cx-*
// class that wrapEmailTemplate's dark-mode <style> block overrides.
const INK = "#1b1b1f";
const PAPER = "#fbf9f4";
const PAPER_DARK = "#1e1b16";
const ACCENT = "#0d7a6c";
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
  const link = safeLink(attrs);
  if (link) {
    out = `<a href="${escapeHtml(link)}" class="cx-link" style="color:${ACCENT};text-decoration:underline;">${out}</a>`;
  }
  return out;
}

// One class + style attribute pair per tag; a repeated style= would be dropped by HTML parsers.
const bodyAttrs = (extra: string) => `class="cx-text" style="${extra}color:${TEXT};font-family:${FONT_SANS};"`;
const headingAttrs = (extra: string) => `class="cx-text" style="${extra}color:${TEXT};font-family:${FONT_SERIF};"`;

export function renderElements(elements: Element[]): { text: string; html: string } {
  const textLines: string[] = [];
  const htmlParts: string[] = [];

  let listStack: "bullet" | "numbered" | null = null;
  let numberedCounter = 0;

  // Lists are table rows, not <li>, so the marker stays on the item's first line when text wraps.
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

  const paragraph = (inner: string) =>
    `<p ${bodyAttrs("margin:0 0 16px;font-size:15px;line-height:1.65;")}>${inner}</p>`;

  for (const el of elements) {
    const content = el.content ?? "";
    switch (ELEMENT_ALIASES[el.type] ?? el.type) {
      case "heading-one":
        closeList();
        textLines.push(`# ${content}`);
        htmlParts.push(
          `<h1 ${headingAttrs("margin:34px 0 14px;font-size:24px;line-height:1.3;font-weight:700;")}>${escapeHtml(content)}</h1>`
        );
        break;
      case "heading-two":
        closeList();
        textLines.push(`## ${content}`);
        // A short accent rule under the heading text marks the section.
        htmlParts.push(
          `<h2 ${headingAttrs("margin:32px 0 2px;font-size:19px;line-height:1.35;font-weight:700;")}>${escapeHtml(content)}</h2>` +
            `<div class="cx-accent-bg" style="width:28px;height:3px;background:${ACCENT};margin:0 0 14px;font-size:0;line-height:0;">&nbsp;</div>`
        );
        break;
      case "heading-three":
        closeList();
        textLines.push(`### ${content}`);
        htmlParts.push(
          `<h3 ${headingAttrs("margin:22px 0 8px;font-size:16px;line-height:1.4;font-weight:700;font-style:italic;")}>${escapeHtml(content)}</h3>`
        );
        break;
      case "text":
        closeList();
        textLines.push(renderInlineText(content, el.attributes));
        htmlParts.push(paragraph(renderInlineHtml(content, el.attributes)));
        break;
      case "bullet": {
        if (listStack !== "bullet") openList("bullet");
        textLines.push(`• ${renderInlineText(content, el.attributes)}`);
        htmlParts.push(
          `<tr>` +
            `<td width="20" valign="top" style="padding:6px 0 12px;">` +
            `<span class="cx-accent-bg" style="display:inline-block;width:7px;height:7px;border-radius:2px;background:${ACCENT};">&nbsp;</span>` +
            `</td>` +
            `<td ${bodyAttrs("padding:0 0 12px;font-size:15px;line-height:1.65;")}>${renderInlineHtml(content, el.attributes)}</td>` +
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
            `<td ${bodyAttrs("padding:1px 0 12px;font-size:15px;line-height:1.65;")}>${renderInlineHtml(content, el.attributes)}</td>` +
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
        htmlParts.push(paragraph(escapeHtml(content)));
        break;
    }
  }
  closeList();

  return { text: textLines.join("\n").trim(), html: htmlParts.join("\n") };
}

const timestamp = () =>
  new Date().toLocaleString("en-US", { dateStyle: "long", timeStyle: "short", timeZone: "UTC" });

export function wrapPlainTextTemplate(subject: string, bodyText: string): string {
  return `${subject}\n${"=".repeat(subject.length)}\n\n${bodyText}\n\n---\nDelivered by Cortex · ${timestamp()} UTC`;
}

// Table-based layout: Outlook desktop renders with Word's engine, which handles tables far better
// than margin:auto centering.
export function wrapEmailTemplate(subject: string, bodyHtml: string): string {
  const safeSubject = escapeHtml(subject);
  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="color-scheme" content="light dark">
    <meta name="supported-color-schemes" content="light dark">
    <style>
      /* Dark-mode overrides for clients that honor <style>; !important outranks the inline styles. */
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
                  <td class="cx-muted" style="font-size:11px;line-height:1.5;letter-spacing:0.06em;text-transform:uppercase;color:${MUTED};font-family:${FONT_SANS};">Delivered by Cortex &middot; ${timestamp()} UTC</td>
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
