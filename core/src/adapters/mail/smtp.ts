// Sending one built message over SMTP; nodemailer does the protocol.
import { isIP } from "node:net";
import { createTransport } from "nodemailer";

/** `secure`: TLS from the start (port 465); otherwise STARTTLS, required unless `plain`. `address`: connect here instead of resolving the host again. */
export type SmtpAccount = { host: string; port: number; secure: boolean; plain: boolean; user: string; pass: string; address?: string };
export type Envelope = { from: string; to: string[] };
export type SendMail = (a: SmtpAccount, raw: Uint8Array, envelope: Envelope) => Promise<void>;

const TIMEOUT_MS = 20_000;

export const sendSmtp: SendMail = async (a, raw, envelope) => {
  const t = createTransport({
    host: a.address ?? a.host,
    port: a.port,
    secure: a.secure,
    requireTLS: !a.secure && !a.plain,
    // The certificate is checked against the name, also when connecting by address.
    ...(isIP(a.host) ? {} : { tls: { servername: a.host } }),
    auth: { user: a.user, pass: a.pass },
    connectionTimeout: TIMEOUT_MS,
    greetingTimeout: TIMEOUT_MS,
    socketTimeout: TIMEOUT_MS * 3,
  });
  try {
    await t.sendMail({ envelope, raw: Buffer.from(raw) });
  } finally {
    t.close();
  }
};
