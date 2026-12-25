// The mail adapter against a real IMAP server, such as GreenMail in a throwaway container. Skipped unless CORTEX_LIVE_IMAP names one.
import { expect, test } from "bun:test";
import { mail } from "../../src/adapters/mail/index.ts";

// imaps://user@host:port, or imap:// for a server without TLS at a local network address (loopback is refused); IMAP_PASS is its password.
const url = process.env.CORTEX_LIVE_IMAP ?? "";
const none = { signal: new AbortController().signal };

test.skipIf(!url)(
  "signs in, lists folders, and searches, reads, flags and moves within the allowlist only",
  async () => {
    const port = mail({ timeZone: () => "UTC" });
    const t = { url, secret: process.env.IMAP_PASS ?? "", mailboxes: ["INBOX"] };
    expect((await port.mailboxes!(t)).map((m) => m.path)).toContain("INBOX");
    expect((await port.listTools(t)).map((x) => x.name)).toEqual(["search", "read", "draft", "send", "deliver_to_self", "move", "flag"]);

    const subject = `Live ${Date.now()}`;
    expect(await port.call(t, "deliver_to_self", { subject, body: "The body." }, none)).toMatchObject({ ok: true });
    const found = await port.call(t, "search", { subject, unread: true }, none);
    const id = /^(\d+@INBOX) /m.exec(found.output)?.[1];
    expect(id).toBeDefined();
    expect((await port.call(t, "read", { id }, none)).output).toContain(`Subject: ${subject}\n\nThe body.`);
    expect(await port.call(t, "flag", { ids: [id], read: true }, none)).toMatchObject({ ok: true });
    expect((await port.call(t, "search", { subject, unread: true }, none)).output).toContain("No messages match");
    expect((await port.call(t, "move", { ids: [id], to: "Drafts" }, none)).ok).toBe(false);
    // By address alone: the server narrows by recipient, and a rule that matches nobody lists nothing.
    const mine = { ...t, mailboxes: [], addresses: [`${new URL(url).username}@*`] };
    expect((await port.call(mine, "search", { mailbox: "INBOX", subject }, none)).output).toContain(subject);
    expect((await port.call(mine, "read", { id }, none)).output).toContain("The body.");
    const nobody = { ...t, mailboxes: [], addresses: ["nobody-here@example.org"] };
    expect((await port.call(nobody, "search", { mailbox: "INBOX", subject }, none)).output).toContain("No messages match");
    expect((await port.call(nobody, "read", { id }, none)).ok).toBe(false);
    await expect(port.listTools({ ...t, secret: "wrong-password" })).rejects.toThrow(`${new URL(url).hostname} said: `);
  },
  30_000,
);
