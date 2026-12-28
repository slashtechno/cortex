import { expect, test } from "bun:test";
import { calendarUrl, firstChoice, mailAccount, mailUrl, pickable } from "../src/lib/mail.ts";
import { mailCall } from "@cortex/shared";
import { toolSubject } from "../src/lib/format.ts";

test("an SMTP server rides on the address, and a mail call reads back as a message", () => {
  expect(mailUrl("me", "mail.example.com", " smtp.example.com:465 ")).toBe("imaps://me@mail.example.com:993?smtp=smtp.example.com%3A465");
  expect(new URL(mailUrl("me", "mail.example.com", "smtp.example.com")).searchParams.get("smtp")).toBe("smtp.example.com");
  const send = { tool: "mcp__work__send", args: { to: "ann@example.com", bcc: "boss@example.com", subject: "Hi", body: "Hello.", reply_to: "3@INBOX" } };
  expect(mailCall(send)).toEqual({ verb: "send", to: "ann@example.com", bcc: "boss@example.com", subject: "Hi", body: "Hello.", replyTo: "3@INBOX" });
  expect(toolSubject(send)).toBe("ann@example.com · Hi");
  expect(mailCall({ tool: "mcp__mail__deliver_to_self", args: { subject: "Digest", body: "x" } })?.verb).toBe("deliver_to_self");
  expect(mailCall({ tool: "mcp__notion__send", args: { channel: "x" } })).toBeNull();
});

test("a mail address is built so it parses, and reads back as the account and server", () => {
  const url = mailUrl(" me@example.com ", "imap.example.com");
  expect(url).toBe("imaps://me%40example.com@imap.example.com:993");
  expect(mailAccount(url)).toEqual({ user: "me@example.com", host: "imap.example.com" });
  expect(mailUrl("me", "127.0.0.1:1143")).toBe("imaps://me@127.0.0.1:1143");
  expect(mailUrl("me", "imap://127.0.0.1:1143")).toBe("imap://me@127.0.0.1:1143");
});

test("a calendar link is saved as webcal, keeping whether it was https", () => {
  expect(calendarUrl("https://calendar.google.com/x/basic.ics")).toBe("webcals://calendar.google.com/x/basic.ics");
  expect(calendarUrl("webcal://p.example/c.ics")).toBe("webcal://p.example/c.ics");
});

test("a folder named Cortex is ticked first, and a folder that holds everything is not offered as one folder", () => {
  const all = [
    { path: "INBOX", all: false },
    { path: "cortex", all: false },
    { path: "[Gmail]/All Mail", all: true },
  ];
  expect(firstChoice(all)).toEqual(["cortex"]);
  expect(pickable(all).map((m) => m.path)).toEqual(["INBOX", "cortex"]);
});

test("a call without a known subject shows its query or first text argument, not JSON", () => {
  expect(toolSubject({ tool: "web_search", args: { count: 8, query: "rss readers" } })).toBe("rss readers");
  expect(toolSubject({ tool: "mcp__notion__fetch", args: { limit: 3, id: "abc" } })).toBe("abc");
  expect(toolSubject({ tool: "mcp__x__ping", args: { n: 1 } })).toBe('{"n":1}');
});

test("forgetting a memory and editing a schedule show what core looked up, and an older log entry what its call said", () => {
  expect(toolSubject({ tool: "forget", args: { id: "n_1", text: "Wrong" }, target: { name: "Likes tea" } })).toBe("Likes tea");
  expect(toolSubject({ tool: "forget", args: { id: "n_1", text: "Likes tea" } })).toBe("Likes tea");
  expect(toolSubject({ tool: "schedule_edit", args: { action: "pause", id: "w_1", title: "Digest" } })).toBe("Digest");
});
