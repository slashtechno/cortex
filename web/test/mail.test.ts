import { expect, test } from "bun:test";
import { calendarUrl, firstChoice, mailAccount, mailUrl, pickable } from "../src/lib/mail.ts";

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
