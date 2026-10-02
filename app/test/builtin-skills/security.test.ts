// Header and IMAP command injection in deliver_email_to_self, and SSRF in ics_calendar.
import { expect, test } from "bun:test";

const { imapQuote, sanitizeHeaderValue } = await import(
  "../../builtin-skills/deliver_email_to_self/index.ts"
);
const { fetchIcsSafely } = await import("../../builtin-skills/ics_calendar/index.ts");

test("imapQuote rejects an embedded CR/LF instead of passing it through into the wire protocol", () => {
  expect(() => imapQuote("INBOX")).not.toThrow();
  expect(() => imapQuote('INBOX\r\nA999 LOGOUT\r\n')).toThrow(/line break/);
  expect(() => imapQuote("INBOX\nSTOLEN")).toThrow(/line break/);
});

test("sanitizeHeaderValue strips embedded CR/LF so a subject can't inject extra email headers", () => {
  expect(sanitizeHeaderValue("hi")).toBe("hi");
  expect(sanitizeHeaderValue("hi\r\nBcc: attacker@example.com")).not.toContain("\r");
  expect(sanitizeHeaderValue("hi\r\nBcc: attacker@example.com")).not.toContain("\n");
  expect(sanitizeHeaderValue("hi\r\nBcc: attacker@example.com")).toBe("hi Bcc: attacker@example.com");
});

test("fetchIcsSafely refuses an internal initial URL", async () => {
  const result = await fetchIcsSafely("http://169.254.169.254/latest/meta-data/");
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.error).toMatch(/internal\/private address/);
});
