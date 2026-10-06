// The Settings page's memory endpoints: list, add, edit and delete entries by id.
import { afterAll, beforeEach, expect, test } from "bun:test";
import { startAuthedServer } from "../helpers/routeServer.ts";

const { clearMemory, MEMORY_MAX_CHARS } = await import("../../src/memory/memory.ts");

const ctx = await startAuthedServer();
afterAll(async () => {
  await clearMemory();
  ctx.stop();
});
beforeEach(() => clearMemory());

const send = (path: string, method: string, body?: unknown) =>
  ctx.authedFetch(`/api/memory${path}`, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });

test("add, list, edit and delete an entry", async () => {
  const added = await (await send("", "POST", { text: "  likes tea  " })).json();
  expect(added.text).toBe("likes tea");

  let listed = await (await send("", "GET")).json();
  expect(listed.entries.map((e: any) => e.text)).toEqual(["likes tea"]);
  expect(listed.agentLimit).toBe(MEMORY_MAX_CHARS);

  expect((await send(`/${added.id}`, "PUT", { text: "likes green tea" })).status).toBe(200);
  listed = await (await send("", "GET")).json();
  expect(listed.entries[0].text).toBe("likes green tea");

  expect((await send(`/${added.id}`, "DELETE")).status).toBe(200);
  expect((await (await send("", "GET")).json()).entries).toEqual([]);
});

test("an unknown id is a 404 and an empty text is rejected", async () => {
  expect((await send("/m404", "PUT", { text: "x" })).status).toBe(404);
  expect((await send("/m404", "DELETE")).status).toBe(404);
  expect((await send("", "POST", { text: "   " })).status).toBe(400);
});

test("the user's own entries are not capped", async () => {
  const res = await send("", "POST", { text: "x".repeat(MEMORY_MAX_CHARS + 200) });
  expect(res.status).toBe(200);
});
