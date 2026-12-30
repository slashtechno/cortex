// A mail body written in Markdown, as HTML for the mail app that opens it.
import { Marked } from "marked";
import sanitizeHtml from "sanitize-html";

const marked = new Marked({
  gfm: true,
  // A single line break in a mail is meant, as in a signature.
  breaks: true,
  renderer: {
    // Raw HTML is shown as written, so `Vec<String>` survives; only a line break counts, as table cells have no other.
    html: ({ text }) => (/^<br\s*\/?>$/i.test(text.trim()) ? "<br>" : Bun.escapeHTML(text)),
    checkbox: ({ checked }) => (checked ? "[x] " : "[ ] "),
    // Mail apps may load a picture on opening, which would tell its server whatever the address holds, with no tap.
    image: ({ href, text }) => `<a href="${Bun.escapeHTML(href)}">${Bun.escapeHTML(text || href)}</a>`,
  },
});

// Mail apps draw tables without lines.
const cell = sanitizeHtml.simpleTransform("td", { style: "border:1px solid #ccc;padding:4px 8px;text-align:left" }, false);

/** Only basic tags, and links to the web, mail or phone. */
export const mailHtml = (md: string): string =>
  sanitizeHtml(marked.parse(md, { async: false }), {
    allowedTags: [..."p br hr h1 h2 h3 h4 h5 h6 strong em del b i u s code pre blockquote ul ol li a table thead tbody tr th td".split(" ")],
    allowedAttributes: { a: ["href"], ol: ["start"], th: ["style"], td: ["style"] },
    allowedSchemes: ["http", "https", "mailto", "tel"],
    allowProtocolRelative: false,
    disallowedTagsMode: "escape",
    transformTags: { td: cell, th: (_, a) => ({ ...cell("th", a), tagName: "th" }) },
  });

/** Text someone else wrote, line for line and never read as Markdown. */
export const plainHtml = (text: string): string => Bun.escapeHTML(text).replaceAll("\n", "<br>");
