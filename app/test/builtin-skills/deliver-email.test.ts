import { afterEach, expect, test } from "bun:test";
import net from "node:net";

const { renderElements, buildMessage, ImapClient, TOOLS } = await import("../../builtin-skills/deliver_email_to_self/index.ts");
const { skillContext } = await import("../../src/skills/context.ts");
const { getVaultSecret, setVaultSecret, deleteVaultSecret } = await import("../../src/vault/vault.ts");

test("every rendered tag carries exactly one style attribute", () => {
  const { html } = renderElements([
    { type: "heading-one", content: "One" },
    { type: "heading-two", content: "Two" },
    { type: "heading-three", content: "Three" },
    { type: "text", content: "Body" },
    { type: "bullet", content: "Item" },
    { type: "numbered", content: "Step" },
  ]);
  for (const tag of html.match(/<[^>]+>/g) ?? []) {
    expect(tag.match(/\sstyle=/g)?.length ?? 0).toBeLessThanOrEqual(1);
  }
  expect(html).toMatch(/<h1 [^>]*margin:34px 0 14px/);
  expect(html).toMatch(/<p [^>]*font-size:15px/);
});

test("only http, https and mailto links are rendered as links", () => {
  const link = (url: string) => renderElements([{ type: "text", content: "x", attributes: [["link", url]] }]);
  expect(link("https://example.com/a").html).toContain('href="https://example.com/a"');
  expect(link("mailto:a@b.co").html).toContain('href="mailto:a@b.co"');
  for (const bad of ["javascript:alert(1)", "data:text/html,hi", " https://x.com", "//evil.test"]) {
    const out = link(bad);
    expect(out.html).not.toContain("href=");
    expect(out.text).toBe("x");
  }
});

const decodeWords = (header: string) =>
  [...header.matchAll(/=\?UTF-8\?B\?([^?]+)\?=/g)].map((m) => Buffer.from(m[1], "base64").toString("utf8")).join("");

test("buildMessage is multipart/alternative with an RFC 2047 subject", () => {
  const subject = "Daily briefing \u{1F324}️ " + "café ".repeat(30);
  const msg = buildMessage({ from: "me@example.com", to: "me@example.com", subject, text: "plain", html: "<p>hi</p>" });
  const [head, ...rest] = msg.split("\r\n\r\n");
  const unfolded = head.replace(/\r\n /g, " ");
  const subjectHeader = unfolded.match(/^Subject: (.*)$/m)![1];
  expect(subjectHeader).not.toMatch(/[^\x20-\x7e]/);
  expect(decodeWords(subjectHeader)).toBe(subject);
  for (const word of subjectHeader.split(" ")) expect(word.length).toBeLessThanOrEqual(75);
  expect(head).toContain("Content-Type: multipart/alternative");
  const boundary = head.match(/boundary="([^"]+)"/)![1];
  expect(boundary.startsWith("cortex_")).toBe(true);
  expect(rest.join("\r\n\r\n")).toContain(`--${boundary}--`);
  expect(msg).not.toMatch(/[^\r]\n/);
});

test("an ASCII subject is left as is, and a subject cannot inject headers", () => {
  const msg = buildMessage({ from: "a@b.co", to: "a@b.co", subject: "hi\r\nBcc: x@y.z", text: "t", html: "h" });
  expect(msg).toContain("Subject: hi Bcc: x@y.z\r\n");
  expect(msg).not.toContain("\r\nBcc:");
});

// Fake IMAP server. `onLine` sees each command; `message` collects the APPEND literal.
type Script = (line: string, sock: net.Socket) => void;
const servers: net.Server[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
});

async function fakeServer(script: Script): Promise<net.Server & { received: string[] }> {
  const received: string[] = [];
  const server = net.createServer((sock) => {
    sock.setEncoding("utf8");
    sock.write("* OK ready\r\n");
    let buf = "";
    sock.on("data", (d: string) => {
      buf += d;
      let i;
      while ((i = buf.indexOf("\r\n")) !== -1) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 2);
        received.push(line);
        script(line, sock);
      }
    });
    sock.on("error", () => {});
  }) as net.Server & { received: string[] };
  server.received = received;
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  servers.push(server);
  return server;
}

const clientFor = (server: net.Server) => {
  const port = (server.address() as net.AddressInfo).port;
  return new ImapClient({ host: "127.0.0.1", port, connect: (cb) => net.connect({ host: "127.0.0.1", port }, cb) });
};

const tagOf = (line: string) => line.split(" ")[0];

test("ImapClient logs in, appends, and logs out against a server that accepts", async () => {
  const server = await fakeServer((line, sock) => {
    if (/^A\d+ APPEND/.test(line)) sock.write("+ go ahead\r\n");
    else if (/^A\d+ (LOGIN|LOGOUT)/.test(line)) sock.write(`${tagOf(line)} OK done\r\n`);
    else if (line === "MESSAGE") sock.write("A2 OK appended\r\n");
  });
  const client = clientFor(server);
  await client.connect();
  await client.login("u", "p");
  await client.append("INBOX", "MESSAGE", true);
  await client.logout();
  expect(server.received.some((l) => l.startsWith("A2 APPEND \"INBOX\" {7}"))).toBe(true);
});

test("an APPEND the server refuses rejects promptly instead of hanging", async () => {
  const server = await fakeServer((line, sock) => {
    if (/^A\d+ APPEND/.test(line)) sock.write(`${tagOf(line)} NO [OVERQUOTA] mailbox full\r\n`);
    else if (/^A\d+ LOGIN/.test(line)) sock.write(`${tagOf(line)} OK\r\n`);
  });
  const client = clientFor(server);
  await client.connect();
  await client.login("u", "p");
  const start = Date.now();
  await expect(client.append("Missing", "m", true)).rejects.toThrow(/IMAP NO.*OVERQUOTA/);
  expect(Date.now() - start).toBeLessThan(2000);
});

test("a connection dropped mid-session rejects pending commands immediately", async () => {
  const server = await fakeServer((line, sock) => {
    if (/^A\d+ LOGIN/.test(line)) sock.destroy();
  });
  const client = clientFor(server);
  await client.connect();
  const start = Date.now();
  await expect(client.login("u", "p")).rejects.toThrow(/closed|ECONNRESET|reset/i);
  expect(Date.now() - start).toBeLessThan(2000);
});

test("a missing IMAP secret returns the friendly error instead of throwing", async () => {
  const ctx = { name: "deliver_email_to_self", secrets: ["IMAP_USER", "IMAP_PASS", "IMAP_HOST", "IMAP_PORT"] };
  // The shared test vault may hold these from another file; clear them (and restore) so no IMAP connection is attempted.
  const saved = { IMAP_USER: await getVaultSecret("IMAP_USER"), IMAP_PASS: await getVaultSecret("IMAP_PASS") };
  await Promise.all([deleteVaultSecret("IMAP_USER"), deleteVaultSecret("IMAP_PASS")]);
  try {
    const result = await skillContext.run(ctx, () => TOOLS[0].execute({ subject: "s", elements: [] }));
    expect(result).toMatch(/IMAP_USER and IMAP_PASS must be set/);
  } finally {
    for (const [key, value] of Object.entries(saved)) if (value !== undefined) await setVaultSecret(key, value);
  }
});

test("the aliases models reach for render as their canonical elements", () => {
  const aliased = renderElements([{ type: "heading", content: "H" }, { type: "list", content: "a" }, { type: "list", content: "b" }]);
  const canonical = renderElements([{ type: "heading-two", content: "H" }, { type: "bullet", content: "a" }, { type: "bullet", content: "b" }]);
  expect(aliased).toEqual(canonical);
});

test("the input schema accepts the aliases", () => {
  const schema = TOOLS[0].inputSchema;
  expect(schema.safeParse({ subject: "s", elements: [{ type: "list", content: "x" }, { type: "heading", content: "y" }] }).success).toBe(true);
  expect(schema.safeParse({ subject: "s", elements: [{ type: "nonsense" }] }).success).toBe(false);
});
