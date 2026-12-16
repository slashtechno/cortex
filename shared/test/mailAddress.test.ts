import { expect, test } from "bun:test";
import { addressLiteral, addressMatches, addressedTo, badAddressPattern } from "../src/mailAddress.ts";

test("a pattern matches the whole address, ignoring case, with * for any run of characters", () => {
  expect(addressMatches("alias-word-word@duck.com", "alias-word-word@duck.com")).toBe(true);
  expect(addressMatches("alias-word-word@duck.com", "x-alias-word-word@duck.com")).toBe(false);
  expect(addressMatches("*@duck.com", "anything@duck.com")).toBe(true);
  expect(addressMatches("*@duck.com", "anything@duck.com.evil.example")).toBe(false);
  expect(addressMatches("me+*@gmail.com", "me+cortex@gmail.com")).toBe(true);
  expect(addressMatches("me+*@gmail.com", "me@gmail.com")).toBe(false);
  expect(addressMatches("a*b*c@x.org", "a1b2c@x.org")).toBe(true);
  expect(addressMatches("a*b*c@x.org", "a1c2b@x.org")).toBe(false);
  // The pieces around a * cannot share characters.
  expect(addressMatches("ab*ba@x.org", "aba@x.org")).toBe(false);
  // Nothing but * is special.
  expect(addressMatches("me.you@x.org", "meXyou@x.org")).toBe(false);
  expect(addressMatches("(a+)+$@x.org", "aaaa@x.org")).toBe(false);
});

test("a hostile pattern against a hostile address answers at once", () => {
  const started = performance.now();
  const pattern = `${"*a".repeat(60)}*b@x.org`;
  for (let i = 0; i < 200; i++) expect(addressMatches(pattern, `${"a".repeat(300)}@x.org`)).toBe(false);
  expect(addressMatches("*@x.org", `${"a".repeat(100_000)}@x.org`)).toBe(false);
  expect(performance.now() - started).toBeLessThan(200);
});

test("any recipient header naming an allowed address admits the message", () => {
  const rules = ["*@duck.com"];
  expect(addressedTo(rules, { to: ["alias@duck.com"], delivered: [] })).toBe(true);
  // Gmail receiving a Duck forward: the server header is the mailbox, the alias is in To.
  expect(addressedTo(rules, { to: ["alias@duck.com"], delivered: ["me@gmail.example"] })).toBe(true);
  expect(addressedTo(rules, { to: ["friend@example.com"], delivered: ["me@gmail.example"] })).toBe(false);
  expect(addressedTo(rules, { to: ["list@news.example"], delivered: ["alias@duck.com"] })).toBe(true);
  expect(addressedTo([], { to: ["alias@duck.com"], delivered: [] })).toBe(false);
});

test("a pattern that is not an address, or that matches nearly everything, is refused", () => {
  expect(badAddressPattern("you+cortex@gmail.com")).toBeNull();
  expect(badAddressPattern("*@duck.com")).toBeNull();
  expect(badAddressPattern("cortex")).toContain("not an address");
  expect(badAddressPattern("*")).toContain("All mail");
  expect(badAddressPattern("*@*")).toContain("matches too much");
  expect(badAddressPattern("*@*.*")).toContain("matches too much");
  expect(addressLiteral("me+*@gmail.com")).toBe("@gmail.com");
});
