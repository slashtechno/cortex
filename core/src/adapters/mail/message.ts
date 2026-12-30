// Writing and reading one message: nodemailer builds it, postal-mime parses it.
import MailComposer from "nodemailer/lib/mail-composer";
import PostalMime, { addressParser } from "postal-mime";
import type { Recipients } from "@cortex/shared";
import type { GivenFile } from "../../ports/box.ts";
import { textOfHtml } from "../../net/html.ts";

/** `replyTo`: the message this answers, whose Message-ID and References keep the thread. Bcc never appears in the built message. */
export type Draft = { from: string; to: string; cc?: string; bcc?: string; subject: string; text: string; html?: string; files?: GivenFile[]; replyTo?: Pick<Parsed, "messageId" | "references"> };

export const compose = (d: Draft): Promise<Buffer> => {
  const parent = d.replyTo?.messageId;
  return new MailComposer({
    from: d.from,
    to: d.to,
    ...(d.cc ? { cc: d.cc } : {}),
    ...(d.bcc ? { bcc: d.bcc } : {}),
    subject: d.subject,
    text: d.text,
    ...(d.html ? { html: d.html } : {}),
    attachments: (d.files ?? []).map((f) => ({ filename: f.name ?? "attachment", contentType: f.type, content: Buffer.from(f.data) })),
    ...(parent ? { inReplyTo: parent, references: [...(d.replyTo?.references ?? []), parent] } : {}),
  })
    .compile()
    .build();
};

/** Every address in a To, Cc or Bcc field, for the SMTP envelope. */
export const envelopeOf = (...fields: (string | undefined)[]): string[] => addresses(fields.flatMap((f) => (f ? addressParser(f) : [])) as Addr[]);

/** `references`: the Message-IDs of the thread so far, oldest first. */
export type Parsed = {
  from: string;
  to: string;
  cc: string;
  date: string;
  subject: string;
  messageId: string;
  references: string[];
  text: string;
  attachments: GivenFile[];
  recipients: Recipients;
};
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
  const top = m.headers.find((h) => h.key === "delivered-to" || h.key === "x-original-to");
  const delivered = addresses(addressParser(top?.value ?? "")).slice(0, 1);
  return {
    recipients: { to: [...addresses(m.to), ...addresses(m.cc)], delivered },
    from: people(m.from ? [m.from] : []),
    to: people(m.to),
    cc: people(m.cc),
    date: m.date ?? "",
    subject: m.subject ?? "",
    messageId: m.messageId ?? "",
    references: (m.references ?? "").split(/\s+/).filter(Boolean),
    // A message with no plain part is read from its HTML.
    text: (m.text ?? (m.html ? textOfHtml(m.html) : "")).trim(),
    attachments: m.attachments.map((a) => ({ name: a.filename, type: a.mimeType, data: typeof a.content === "string" ? new TextEncoder().encode(a.content) : new Uint8Array(a.content) })),
  };
}
