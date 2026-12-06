// Writing and reading one message: nodemailer builds it, postal-mime parses it.
import MailComposer from "nodemailer/lib/mail-composer";
import PostalMime from "postal-mime";
import { fromHtml } from "hast-util-from-html";
import { toText } from "hast-util-to-text";

export type Draft = { from: string; to: string; cc?: string; subject: string; text: string; inReplyTo?: string };

export const compose = (d: Draft): Promise<Buffer> =>
  new MailComposer({ from: d.from, to: d.to, ...(d.cc ? { cc: d.cc } : {}), subject: d.subject, text: d.text, ...(d.inReplyTo ? { inReplyTo: d.inReplyTo, references: d.inReplyTo } : {}) })
    .compile()
    .build();

export type Parsed = { from: string; to: string; cc: string; date: string; subject: string; messageId: string; text: string; attachments: string[] };

type Addr = { name?: string; address?: string; group?: Addr[] };
const people = (list: Addr[] | undefined): string =>
  (list ?? [])
    .flatMap((a) => a.group ?? [a])
    .map((a) => (a.name ? `${a.name} <${a.address ?? ""}>` : (a.address ?? "")))
    .join(", ");

export async function parse(source: Uint8Array): Promise<Parsed> {
  const m = await PostalMime.parse(source);
  return {
    from: people(m.from ? [m.from] : []),
    to: people(m.to),
    cc: people(m.cc),
    date: m.date ?? "",
    subject: m.subject ?? "",
    messageId: m.messageId ?? "",
    // A message with no plain part is read from its HTML.
    text: (m.text ?? (m.html ? toText(fromHtml(m.html)) : "")).trim(),
    attachments: m.attachments.map((a) => a.filename ?? "(unnamed)"),
  };
}
