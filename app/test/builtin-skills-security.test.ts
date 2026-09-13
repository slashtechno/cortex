// Regression for 3 real vulnerabilities a background security review caught in the built-in
// skills right after they were first committed: header injection and IMAP command injection in
// deliver_email_to_self, and SSRF in ics_calendar (both take model-supplied string arguments that
// were previously embedded into a wire protocol with no sanitization).
import { expect, test } from "bun:test";

const { imapQuote, sanitizeHeaderValue } = await import(
  "../builtin-skills/deliver_email_to_self/index.ts"
);
const { resolvesToBlockedAddress } = await import("../src/net/ssrfGuard.ts");
const { fetchIcsSafely } = await import("../builtin-skills/ics_calendar/index.ts");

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

test("ics_calendar's fetch is blocked from reaching internal/private addresses (SSRF)", async () => {
  // IP-literal hosts short-circuit resolvesToBlockedAddress's DNS lookup entirely, so these are
  // fast/deterministic/offline — no real network call happens for any of them.
  expect(await resolvesToBlockedAddress("169.254.169.254")).toBe(true); // cloud metadata
  expect(await resolvesToBlockedAddress("127.0.0.1")).toBe(true); // loopback — the app's own API
  expect(await resolvesToBlockedAddress("10.0.0.5")).toBe(true); // RFC1918
  expect(await resolvesToBlockedAddress("8.8.8.8")).toBe(false); // a real public address
});

// The redirect-hop re-validation itself (does a 302 to an internal address get caught, not just
// the starting URL) is tested once, properly, in http-request-tool.test.ts against the SHARED
// safeFetch() fetchIcsSafely now delegates to — not duplicated here. An earlier version of this
// test used a real local Bun.serve() server as the redirect SOURCE, which the real (unmocked)
// blocklist already refuses at hop 0 (localhost is loopback) — it passed, but for the wrong
// reason, never actually exercising the per-hop check it claimed to cover. See that file's own
// comment for why a mocked blocklist is what makes this testable at all.

test("fetchIcsSafely refuses the initial URL itself when it's already internal (no redirect needed)", async () => {
  // Not just the redirect-hop check — the very first URL still has to pass too, otherwise this
  // whole function would only be a redirect guard, not an SSRF guard.
  const result = await fetchIcsSafely("http://169.254.169.254/latest/meta-data/");
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.error).toMatch(/internal\/private address/);
});
