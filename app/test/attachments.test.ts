// Unit coverage for the vision-capability heuristic and attachment content-
// block building (models/discovery.ts, attachments/attachments.ts), plus
// the upload/list/remove/send routes end to end against a real in-process
// server. No PDF case here — pdftotext runs in `exec`, which isn't up during
// `bun test`; app/src/attachments/pdf.ts is exercised manually against the
// live stack instead. Shared DB/auth/vault fixture (see app/test/setup.ts).
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

const { supportsVision } = await import("../src/models/discovery.ts");
const { classify, safeFilename, buildMessageContent } = await import("../src/attachments/attachments.ts");
const { default: app } = await import("../src/index.ts");

test("supportsVision is honestly false, not guessed, when a provider has no detectable capabilities", async () => {
  // "nonexistent-provider" has no [providers.*] entry, so discovery.ts's
  // getModelCapabilities can't even attempt a probe. No prefix-list
  // fallback here on purpose — a static "known vision models" list goes
  // stale the moment a new model ships, so undetected means "no", not "guess."
  expect(await supportsVision("nonexistent-provider", "gpt-4o")).toBe(false);
  expect(await supportsVision("nonexistent-provider", "deepseek-v4-flash")).toBe(false);
});

test("classify sorts by extension", () => {
  expect(classify("photo.PNG")).toBe("image");
  expect(classify("report.pdf")).toBe("pdf");
  expect(classify("notes.md")).toBe("text");
  expect(classify("archive.zip")).toBe("other");
});

test("safeFilename strips path components and disallowed characters", () => {
  expect(safeFilename("../../etc/passwd")).toBe("passwd");
  expect(safeFilename("my photo (1).png")).toBe("my_photo__1_.png");
  expect(safeFilename("")).toBe("file");
});

const SESSION_DATA_PATH = process.env.CORTEX_SESSION_DATA_PATH!;

test("buildMessageContent: no attachments passes text through unchanged", async () => {
  const content = await buildMessageContent("unit-test-session", "hello", [], true);
  expect(content).toBe("hello");
});

test("buildMessageContent: image with vision=true embeds an image block", async () => {
  const dir = join(SESSION_DATA_PATH, "unit-test", "uploads");
  await mkdir(dir, { recursive: true });
  const relPath = "uploads/abc123_pixel.png";
  await writeFile(join(SESSION_DATA_PATH, "unit-test", relPath), Buffer.from([0x89, 0x50, 0x4e, 0x47]));

  const content = await buildMessageContent(
    "unit-test",
    "look at this",
    [{ filename: "pixel.png", relPath, kind: "image", size: 4 }],
    true
  );
  expect(Array.isArray(content)).toBe(true);
  const blocks = content as any[];
  expect(blocks[0]).toEqual({ type: "text", text: "look at this" });
  expect(blocks[1].type).toBe("image");
  expect(blocks[1].mediaType).toBe("image/png");
});

test("buildMessageContent: image with vision=false falls back to a text note, never an image block", async () => {
  const content = await buildMessageContent(
    "unit-test",
    "",
    [{ filename: "pixel.png", relPath: "uploads/abc123_pixel.png", kind: "image", size: 4 }],
    false
  );
  const blocks = content as any[];
  expect(blocks.every((b) => b.type === "text")).toBe(true);
  expect(blocks[0].text).toContain("doesn't support vision");
});

test("buildMessageContent: text file is inlined with a [Contents of ...] header", async () => {
  const dir = join(SESSION_DATA_PATH, "unit-test-2", "uploads");
  await mkdir(dir, { recursive: true });
  const relPath = "uploads/def456_notes.md";
  await writeFile(join(SESSION_DATA_PATH, "unit-test-2", relPath), "# hello world");

  const content = await buildMessageContent(
    "unit-test-2",
    "",
    [{ filename: "notes.md", relPath, kind: "text", size: 13 }],
    false
  );
  const blocks = content as any[];
  expect(blocks[0].text).toContain("[Contents of notes.md]");
  expect(blocks[0].text).toContain("# hello world");
});

const server = Bun.serve({ port: 0, fetch: app.fetch, idleTimeout: 0 });
const base = `http://localhost:${server.port}`;
const IP = "10.0.0.4";
let cookie: string;

beforeAll(async () => {
  const login = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": IP },
    body: JSON.stringify({ password: "testpass123" }),
  });
  const raw = login.headers.getSetCookie?.() ?? [login.headers.get("set-cookie") ?? ""];
  cookie = raw.find((c) => c.startsWith("cortex_session="))!.split(";")[0]!;
  expect(cookie).toBeTruthy();
});

afterAll(() => {
  server.stop(true);
});

function authedFetch(path: string, init: RequestInit = {}) {
  return fetch(`${base}${path}`, { ...init, headers: { ...init.headers, Cookie: cookie } });
}

test("upload, list, remove, and send with an attachment end to end", async () => {
  const sessionRes = await authedFetch("/api/sessions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode: "basic" }),
  });
  const session = await sessionRes.json();

  const form = new FormData();
  form.append("file", new Blob(["hello from a test"], { type: "text/plain" }), "notes.txt");
  const uploadRes = await authedFetch(`/api/sessions/${session.id}/upload`, { method: "POST", body: form });
  expect(uploadRes.status).toBe(200);
  const meta = await uploadRes.json();
  expect(meta.filename).toBe("notes.txt");
  expect(meta.kind).toBe("text");

  const listRes = await authedFetch(`/api/sessions/${session.id}/upload`);
  expect((await listRes.json()).length).toBe(1);

  // Serve the uploaded bytes back.
  const getRes = await authedFetch(`/api/sessions/${session.id}/files/${meta.relPath}`);
  expect(getRes.status).toBe(200);
  expect(await getRes.text()).toBe("hello from a test");
  // SECURITY: a served file must never come back as a browser-executable
  // type the raw URL could be opened as, regardless of what's in it —
  // fixed content-type, nosniff, and (for non-images) forced download.
  expect(getRes.headers.get("content-type")).toBe("text/plain; charset=utf-8");
  expect(getRes.headers.get("x-content-type-options")).toBe("nosniff");
  expect(getRes.headers.get("content-disposition")).toContain("attachment");

  // An uploaded .html file must come back as text/plain + attachment, not
  // text/html — classify()'s "text" kind covers .html, and this route must
  // not let the extension pick the served Content-Type.
  const htmlForm = new FormData();
  htmlForm.append("file", new Blob(["<script>alert(1)</script>"], { type: "text/html" }), "evil.html");
  const htmlUploadRes = await authedFetch(`/api/sessions/${session.id}/upload`, { method: "POST", body: htmlForm });
  const htmlMeta = await htmlUploadRes.json();
  const htmlGetRes = await authedFetch(`/api/sessions/${session.id}/files/${htmlMeta.relPath}`);
  expect(htmlGetRes.headers.get("content-type")).toBe("text/plain; charset=utf-8");
  expect(htmlGetRes.headers.get("content-disposition")).toContain("attachment");

  // Path traversal past the session's data dir must 404, not serve arbitrary files.
  const escapeRes = await authedFetch(`/api/sessions/${session.id}/files/../../config.toml`);
  expect(escapeRes.status).toBe(404);

  // Deleting a session file: the human-facing counterpart to session_files_delete.
  const deleteRes = await authedFetch(`/api/sessions/${session.id}/files/${meta.relPath}`, { method: "DELETE" });
  expect(deleteRes.status).toBe(200);
  expect(await authedFetch(`/api/sessions/${session.id}/files/${meta.relPath}`).then((r) => r.status)).toBe(404);
  // Deleting an already-gone file 404s rather than silently succeeding.
  expect(await authedFetch(`/api/sessions/${session.id}/files/${meta.relPath}`, { method: "DELETE" }).then((r) => r.status)).toBe(404);
  // Path traversal on delete must 404 too, not delete arbitrary files.
  expect(
    await authedFetch(`/api/sessions/${session.id}/files/../../config.toml`, { method: "DELETE" }).then((r) => r.status)
  ).toBe(404);

  // A second upload, removed before send — must not appear in the sent message.
  const form2 = new FormData();
  form2.append("file", new Blob(["discard me"], { type: "text/plain" }), "scratch.txt");
  const upload2Res = await authedFetch(`/api/sessions/${session.id}/upload`, { method: "POST", body: form2 });
  const meta2 = await upload2Res.json();
  const removeRes = await authedFetch(`/api/sessions/${session.id}/upload/${meta2.id}`, { method: "DELETE" });
  expect(removeRes.status).toBe(200);

  const sendRes = await authedFetch(`/api/sessions/${session.id}/messages`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: "here's a file" }),
  });
  expect(sendRes.status).toBe(202);

  // Pending list is empty after send — everything in it was consumed.
  const afterSendList = await authedFetch(`/api/sessions/${session.id}/upload`);
  expect((await afterSendList.json()).length).toBe(0);
});

test("attachment-only send (no text) is accepted; truly empty send is rejected", async () => {
  const sessionRes = await authedFetch("/api/sessions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode: "basic" }),
  });
  const session = await sessionRes.json();

  const emptyRes = await authedFetch(`/api/sessions/${session.id}/messages`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({}),
  });
  expect(emptyRes.status).toBe(400);

  const form = new FormData();
  form.append("file", new Blob(["x"], { type: "text/plain" }), "x.txt");
  await authedFetch(`/api/sessions/${session.id}/upload`, { method: "POST", body: form });

  const attachOnlyRes = await authedFetch(`/api/sessions/${session.id}/messages`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({}),
  });
  expect(attachOnlyRes.status).toBe(202);
});

test("image upload is rejected server-side for a non-vision session model", async () => {
  const sessionRes = await authedFetch("/api/sessions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode: "basic", model: "deepseek-v4-flash" }),
  });
  const session = await sessionRes.json();

  const form = new FormData();
  form.append("file", new Blob([Buffer.from([0x89, 0x50, 0x4e, 0x47])], { type: "image/png" }), "pixel.png");
  const res = await authedFetch(`/api/sessions/${session.id}/upload`, { method: "POST", body: form });
  expect(res.status).toBe(400);
  expect((await res.json()).error).toContain("doesn't support images");
});
