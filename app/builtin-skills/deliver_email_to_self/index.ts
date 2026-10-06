import { z } from "zod";
import { getSecret } from "../../../app/src/skills/getSecret.ts";
import { ImapClient } from "./imap.ts";
import { ELEMENT_ALIASES, renderElements, wrapEmailTemplate, wrapPlainTextTemplate, type Element } from "./render.ts";
import { buildMessage } from "./message.ts";

export { imapQuote, ImapClient } from "./imap.ts";
export { renderElements, wrapEmailTemplate, wrapPlainTextTemplate } from "./render.ts";
export { buildMessage, sanitizeHeaderValue, encodeHeaderText } from "./message.ts";

// IMAP_HOST and IMAP_PORT are optional: unset means Gmail (imap.gmail.com:993).
export const REQUIRES = {
  secrets: ["IMAP_USER", "IMAP_PASS", "IMAP_HOST", "IMAP_PORT"],
};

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
              .enum([
                "heading-one",
                "heading-two",
                "heading-three",
                "text",
                "bullet",
                "numbered",
                "newline",
                "divider",
                ...(Object.keys(ELEMENT_ALIASES) as ["list", "heading"]),
              ])
              .describe('Element type. "list" is a bullet and "heading" is heading-two.'),
            content: z.string().optional().describe("Text content for headings, text blocks, and list items."),
            attributes: z
              .array(z.tuple([z.string(), z.string()]))
              .optional()
              .describe("Inline formatting as [name, value] pairs: [\"bold\",\"true\"], [\"italic\",\"true\"], [\"code\",\"true\"], [\"strikethrough\",\"true\"], [\"link\",\"https://...\"] (links must start with http:, https: or mailto:)."),
          })
        )
        .describe("Body content as a list of block elements."),
      mailbox: z.string().optional().describe("Target mailbox or label. Default 'INBOX'."),
      markAsRead: z.boolean().optional().describe("Deliver already marked read instead of unread. Default false."),
    }),
    // Sandboxed: `to` is always the user's own IMAP_USER, never a model argument, so there is no destination to classify.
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
      // Read as optional so a missing secret yields this message instead of getSecret's throw.
      const user = await getSecret("IMAP_USER", { optional: true });
      const pass = await getSecret("IMAP_PASS", { optional: true });
      if (!user || !pass) {
        return "Error: IMAP_USER and IMAP_PASS must be set in Vault (Gmail: enable IMAP + create an app password).";
      }
      const host = (await getSecret("IMAP_HOST", { optional: true })) || "imap.gmail.com";
      const portSecret = await getSecret("IMAP_PORT", { optional: true });
      const port = portSecret ? Number(portSecret) : 993;
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        return `Error: IMAP_PORT must be a valid port number, got ${JSON.stringify(portSecret)}.`;
      }

      const { text, html } = renderElements(elements);
      const message = buildMessage({
        from: user,
        to: user,
        subject,
        text: wrapPlainTextTemplate(subject, text),
        html: wrapEmailTemplate(subject, html),
      });

      const client = new ImapClient({ host, port });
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
