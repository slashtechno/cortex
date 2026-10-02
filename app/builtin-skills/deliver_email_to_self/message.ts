// RFC 5322 message builder: UTF-8, base64 bodies, multipart/alternative (text + html).
const CRLF = "\r\n";

function base64Body(content: string): string {
  const encoded = Buffer.from(content, "utf8").toString("base64");
  return (encoded.match(/.{1,76}/g) ?? [encoded]).join(CRLF);
}

// The subject is model-supplied. An embedded CR/LF would smuggle in extra headers (a real Bcc), so
// it is stripped; header values are single logical lines and never need one.
export function sanitizeHeaderValue(s: string): string {
  return s.replace(/[\r\n]+/g, " ");
}

// RFC 2047 encoded words (max 75 chars each, so 45 source bytes), split on code-point boundaries
// and folded onto continuation lines. ASCII subjects pass through unchanged.
export function encodeHeaderText(s: string): string {
  if (/^[\x20-\x7e]*$/.test(s)) return s;
  const words: string[] = [];
  let chunk = "";
  for (const ch of s) {
    if (Buffer.byteLength(chunk + ch, "utf8") > 45) {
      words.push(chunk);
      chunk = "";
    }
    chunk += ch;
  }
  if (chunk) words.push(chunk);
  return words.map((w) => `=?UTF-8?B?${Buffer.from(w, "utf8").toString("base64")}?=`).join(CRLF + " ");
}

export function buildMessage(input: {
  from: string;
  to: string;
  subject: string;
  text: string;
  html: string;
}): string {
  const from = sanitizeHeaderValue(input.from);
  const to = sanitizeHeaderValue(input.to);
  const subject = encodeHeaderText(sanitizeHeaderValue(input.subject));
  const date = new Date();
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const pad = (n: number) => String(n).padStart(2, "0");
  const rfcDate =
    `${days[date.getUTCDay()]}, ${pad(date.getUTCDate())} ${months[date.getUTCMonth()]} ` +
    `${date.getUTCFullYear()} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())} +0000`;
  const domain = (from.match(/@([^>]+)/) || [null, "localhost"])[1];
  const messageId = `<${Date.now().toString(16)}${Math.random().toString(16).slice(2)}@${domain}>`;
  const boundary = `cortex_${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`;

  const headers = [
    `From: ${from}`,
    `To: ${to}`,
    `Subject: ${subject}`,
    `Date: ${rfcDate}`,
    `Message-ID: ${messageId}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ];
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

  return headers.join(CRLF) + CRLF + CRLF + body;
}
