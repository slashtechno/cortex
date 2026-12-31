// Writing one mail and reading one. Agents write Markdown, which is sent as text and formatted.
import { convert } from "html-to-text";
import MarkdownIt from "markdown-it";
import MailComposer from "nodemailer/lib/mail-composer/index.js";
import PostalMime, { type Address } from "postal-mime";

export type File = { name: string; content: Buffer };
export type Draft = {
  from: { name: string; address: string };
  to: string;
  cc?: string;
  bcc?: string;
  subject: string;
  body: string;
  files: File[];
  answers?: Mail;
  forwards?: Mail;
};

// HTML in the text is shown as written. A picture stays a link: opening the mail would load it, which tells
// its server whatever its address holds.
const markdown = new MarkdownIt({ html: false, breaks: true, linkify: true }).disable("image");

const formatted = (text: string) =>
  markdown
    .render(text)
    .replaceAll("<table>", '<table border="1" cellpadding="6" style="border-collapse:collapse">');

export function compose(draft: Draft): Promise<Buffer> {
  const { from, to, cc, bcc, subject, body, answers, forwards } = draft;
  const quoted = forwards && describeForward(forwards);
  const files = [...draft.files, ...(forwards?.files ?? [])];
  return new MailComposer({
    ...{ from, to, cc, bcc, subject },
    text: quoted ? `${body}\n\n${quoted}` : body,
    // Someone else's text is never read as Markdown.
    html: formatted(body) + (quoted ? `<pre style="white-space:pre-wrap">${escapeHtml(quoted)}</pre>` : ""),
    attachments: files.map(({ name, content }) => ({ filename: name, content })),
    // These two keep an answer in its conversation.
    ...(answers && { inReplyTo: answers.id, references: [...answers.references, answers.id] }),
  })
    .compile()
    .build();
}

const { escapeHtml } = markdown.utils;

const describeForward = ({ from, to, date, subject, text }: Mail) =>
  `---------- Forwarded message ----------\nFrom: ${from}\nTo: ${to}\nDate: ${date}\nSubject: ${subject}\n\n${text}`;

export type Mail = {
  id: string;
  /** The mails before it in the conversation, oldest first. */
  references: string[];
  from: string;
  to: string;
  cc: string;
  /** Everybody it was addressed or delivered to, as bare addresses. */
  recipients: string[];
  date: string;
  subject: string;
  text: string;
  files: File[];
};

/** Reads a whole mail, or only its headers. */
export async function parseMail(source: Buffer): Promise<Mail> {
  const mail = await PostalMime.parse(source, { attachmentEncoding: "arraybuffer" });
  const delivered = mail.headers
    .filter(({ key }) => key === "delivered-to" || key === "x-original-to")
    .map(({ value }) => value.replace(/[<>]/g, "").trim());
  return {
    id: mail.messageId ?? "",
    references: (mail.references ?? "").split(/\s+/).filter(Boolean),
    from: people(mail.from && [mail.from]),
    to: people(mail.to),
    cc: people(mail.cc),
    recipients: [...delivered, ...each(mail.to), ...each(mail.cc)].map((address) => address.toLowerCase()),
    date: mail.date ?? "",
    subject: mail.subject ?? "",
    text: (mail.text?.trim() || convert(mail.html ?? "", { wordwrap: false })).trim(),
    files: mail.attachments.map(({ filename, content }) => ({
      name: filename || "attachment",
      content: Buffer.from(content as ArrayBuffer),
    })),
  };
}

const flat = (list: Address[] = []) => list.flatMap((one) => one.group ?? [one]);
const each = (list?: Address[]) => flat(list).flatMap(({ address }) => address || []);
export const people = (list?: Address[]) =>
  flat(list)
    .map(({ name, address }) => (name ? `${name} <${address}>` : address))
    .join(", ");
