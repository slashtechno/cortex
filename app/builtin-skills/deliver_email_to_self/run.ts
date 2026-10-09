// Delivers a message into the user's own inbox. Input: JSON on stdin { subject, elements, mailbox?, markAsRead? }.
// Credentials come from the environment: IMAP_USER, IMAP_PASS, and optionally IMAP_HOST and IMAP_PORT.
import { ImapClient } from "./imap.ts";
import { buildMessage } from "./message.ts";
import { renderElements, wrapEmailTemplate, wrapPlainTextTemplate, type Element } from "./render.ts";

const input = JSON.parse(await Bun.stdin.text()) as { subject: string; elements: Element[]; mailbox?: string; markAsRead?: boolean };
const user = process.env.IMAP_USER;
const pass = process.env.IMAP_PASS;
if (!user || !pass) {
  console.error("IMAP_USER and IMAP_PASS must be set in the Vault and named in the command's secrets (Gmail: enable IMAP and create an app password).");
  process.exit(1);
}
const host = process.env.IMAP_HOST || "imap.gmail.com";
const port = process.env.IMAP_PORT ? Number(process.env.IMAP_PORT) : 993;
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error(`IMAP_PORT must be a valid port number, got ${JSON.stringify(process.env.IMAP_PORT)}.`);
  process.exit(1);
}

const { text, html } = renderElements(input.elements);
const message = buildMessage({ from: user, to: user, subject: input.subject, text: wrapPlainTextTemplate(input.subject, text), html: wrapEmailTemplate(input.subject, html) });

const client = new ImapClient({ host, port });
await client.connect();
try {
  await client.login(user, pass);
  await client.append(input.mailbox ?? "INBOX", message, !input.markAsRead);
} finally {
  await client.logout();
}
console.log(JSON.stringify({ ok: true, subject: input.subject, deliveredTo: input.mailbox ?? "INBOX" }));
