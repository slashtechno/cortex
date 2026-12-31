import assert from "node:assert/strict";
import { test } from "node:test";
import type { ImapFlow } from "imapflow";
import PostalMime from "postal-mime";
import { listEvents } from "../server/connections/calendar.ts";
import { MailAccount } from "../server/connections/mail/account.ts";
import { compose, parseMail } from "../server/connections/mail/message.ts";

const data = { address: "robin@example.com", sender: "", user: "", secret: "", imap: "", smtp: "" };

test("mail outside the chosen folders stays unseen, unless it is to a chosen address", async () => {
  const mails: Record<string, string> = {
    "1": "To: robin@example.com\r\nSubject: private\r\n\r\n",
    "2": "To: Shop <orders@example.net>\r\nSubject: order\r\n\r\n",
    "3": "To: orders@example.net.example.org\r\nSubject: not the same\r\n\r\n",
  };
  const moved: number[] = [];
  const imap = {
    getMailboxLock: async () => ({ release() {} }),
    fetchOne: async (uid: string) => ({
      headers: Buffer.from(mails[uid]!),
      source: Buffer.from(mails[uid]!),
    }),
    messageMove: async (uids: number[]) => moved.push(...uids),
  } as unknown as ImapFlow;
  const account = new MailAccount({ ...data, folders: ["Inbox"], recipients: ["@example.net"] }, imap);
  assert.equal((await account.read("1@INBOX")).subject, "private");
  assert.equal((await account.read("2@Other")).subject, "order");
  await assert.rejects(account.read("1@Other"), /no mail/);
  await assert.rejects(account.read("3@Other"), /no mail/);
  await assert.rejects(account.move(["1@INBOX"], "Other"), /may not use/);
  await assert.rejects(account.move(["2@Other", "1@Other"], "INBOX"), /no mail/); // not even the first
  assert.deepEqual(moved, []);
});

test("a mail is formatted without running or loading anything, and an answer stays in its conversation", async () => {
  const first = await parseMail(
    Buffer.from("Message-ID: <a@example.com>\r\nReferences: <0@example.com>\r\n\r\nHi"),
  );
  const body = "**Hi** <script>x</script> ![photo](https://example.org/p.png) [x](javascript:y)";
  const draft = {
    from: { name: "Robin", address: "robin@example.com" },
    to: "sam@example.com",
    subject: "Grüße",
    body,
    files: [],
  };
  const source = await compose({ ...draft, bcc: "kim@example.com", answers: first });
  const mail = await parseMail(source);
  assert.equal(mail.subject, "Grüße");
  assert.deepEqual(mail.references, ["<0@example.com>", "<a@example.com>"]);
  assert.doesNotMatch(source.toString(), /kim@example\.com/);
  const { html } = await PostalMime.parse(source);
  assert.doesNotMatch(html!, /<script|<img|href="javascript/i);
  assert.match(html!, /<strong>Hi<\/strong>/);
});

test("events are on the user's own days, also whole days and changed ones of a series", () => {
  const event = (lines: string) => `BEGIN:VEVENT\r\n${lines}\r\nEND:VEVENT\r\n`;
  const calendar = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${[
    "UID:day\r\nSUMMARY:Holiday\r\nDTSTART;VALUE=DATE:20270601\r\nDTEND;VALUE=DATE:20270603",
    "UID:weekly\r\nSUMMARY:Standup\r\nDTSTART:20270601T070000Z\r\nDTEND:20270601T071500Z\r\nRRULE:FREQ=DAILY",
    "UID:weekly\r\nSUMMARY:Standup, late\r\nRECURRENCE-ID:20270602T070000Z\r\nDTSTART:20270602T100000Z\r\nDTEND:20270602T101500Z",
  ]
    .map(event)
    .join("")}END:VCALENDAR\r\n`;
  const on = (day: string, zone: string) => {
    const start = Temporal.PlainDate.from(day).toZonedDateTime(zone).epochMilliseconds;
    return listEvents(calendar, start, start + 86_400_000, zone);
  };
  assert.deepEqual(on("2027-06-02", "Asia/Tokyo"), [
    "2027-06-01 to 2027-06-02 | Holiday",
    "2027-06-02 19:00 to 2027-06-02 19:15 | Standup, late",
  ]);
  assert.deepEqual(on("2027-06-03", "America/Los_Angeles"), [
    "2027-06-03 00:00 to 2027-06-03 00:15 | Standup",
  ]);
});
