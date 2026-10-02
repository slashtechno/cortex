import { afterAll, expect, test } from "bun:test";

const { startRouteServer } = await import("../helpers/routeServer.ts");
const { createSession, setStatus } = await import("../../src/db/sessions.ts");
const { writeSessionFile } = await import("../../src/sessionData/store.ts");

const ctx = await startRouteServer("10.7.2.1");
afterAll(() => ctx.stop());

test("pending-upload routes 404 for an unknown session", async () => {
  expect((await ctx.api("/sessions/nope/upload")).status).toBe(404);
  expect((await ctx.api("/sessions/nope/upload/abc", { method: "DELETE" })).status).toBe(404);
});

test("a send rejected with 409 keeps the pending attachments", async () => {
  const s = createSession({ provider: "p", model: "m" });
  const form = new FormData();
  form.set("file", new File(["notes"], "notes.txt", { type: "text/plain" }));
  expect((await ctx.api(`/sessions/${s.id}/upload`, { method: "POST", body: form })).status).toBe(200);

  setStatus(s.id, "WAITING_FOR_CONFIRMATION");
  const send = await ctx.json(`/sessions/${s.id}/messages`, "POST", { text: "hi" });
  expect(send.status).toBe(409);

  const pending = (await (await ctx.api(`/sessions/${s.id}/upload`)).json()) as unknown[];
  expect(pending.length).toBe(1);
});

test("uploaded svg and html are served as inert downloads", async () => {
  const s = createSession({ provider: "p", model: "m" });
  for (const [name, type] of [["x.svg", "application/octet-stream"], ["x.html", "text/plain; charset=utf-8"]] as const) {
    await writeSessionFile(s.id, name, "<script>alert(1)</script>");
    const res = await ctx.api(`/sessions/${s.id}/files/${name}`);
    expect(res.headers.get("content-type")).toBe(type);
    expect(res.headers.get("content-disposition")).toStartWith("attachment");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("content-security-policy")).toBe("sandbox");
  }
});
