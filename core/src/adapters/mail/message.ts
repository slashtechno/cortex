// Writing and reading one message: nodemailer builds it, postal-mime parses it.
import MailComposer from "nodemailer/lib/mail-composer";
import PostalMime, { addressParser } from "postal-mime";
import type { Recipients } from "@cortex/shared";
import { fromHtml } from "hast-util-from-html";
import { toText } from "hast-util-to-text";

export type Draft = { from: string; to: string; cc?: string; subject: string; text: string; inReplyTo?: string };

export const compose = (d: Draft): Promise<Buffer> =>
  new MailComposer({ from: d.from, to: d.to, ...(d.cc ? { cc: d.cc } : {}), subject: d.subject, text: d.text, ...(d.inReplyTo ? { inReplyTo: d.inReplyTo, references: d.inReplyTo } : {}) })
    .compile()
    .build();

export type Parsed = { from: string; to: string; cc: string; date: string; subject: string; messageId: string; text: string; attachments: string[]; recipients: Recipients };
export type { Recipients };

type Addr = { name?: string; address?: string; group?: Addr[] };
const people = (list: Addr[] | undefined): string =>
  (list ?? [])
    .flatMap((a) => a.group ?? [a])
    .map((a) => (a.name ? `${a.name} <${a.address ?? ""}>` : (a.address ?? "")))
    .join(", ");

const addresses = (list: Addr[] | undefined): string[] => (list ?? []).flatMap((a) => a.group ?? [a]).flatMap((a) => (a.address ? [a.address] : []));

/** The recipients of a message, from the whole message or from its header block alone. */
export async function recipientsOf(source: Uint8Array): Promise<Recipients> {
  return (await parse(source)).recipients;
}

export async function parse(source: Uint8Array): Promise<Parsed> {
  const m = await PostalMime.parse(source);
  // The receiving server puts its header above everything the sender wrote, so only the topmost one is its word:
  // a Delivered-To lower down may have been typed by the sender.
  const top = (key: string) => m.headers.find((h) => h.key === key);
  const delivered = addresses(addressParser((top("delivered-to") ?? top("x-original-to"))?.value ?? "")).slice(0, 1);
  return {
    recipients: { to: [...addresses(m.to), ...addresses(m.cc)], delivered },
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
