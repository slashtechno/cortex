import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { deleteBox, exposeApp, getBox, listBoxes, setBox, unexposeApp } from "../server/boxes/pouch.ts";

test("an admin of pouch sees and changes only their own boxes", async (t) => {
  const mine = { name: "mine", owner: "robin", apps: [{ hostname: "mine.example.com" }] };
  const theirs = { name: "theirs", owner: "sam", apps: [{ hostname: "theirs.example.com" }] };
  const answers: Record<string, unknown> = {
    "/api/me": { user: { name: "robin", role: "admin" } },
    "/api/boxes": [mine, theirs],
    "/api/boxes/mine": mine,
    "/api/boxes/theirs": theirs,
  };
  const changes: string[] = [];
  const server = createServer((request, response) => {
    if (request.method !== "GET") changes.push(`${request.method} ${request.url}`);
    response.end(JSON.stringify(answers[request.url!]));
  });
  await once(server.listen(0, "127.0.0.1"), "listening");
  t.after(() => server.close());
  const pouch = { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, token: "" };

  assert.deepEqual(await listBoxes(pouch), [mine]);
  for (const use of [
    () => getBox(pouch, "theirs"),
    () => deleteBox(pouch, "theirs"),
    () => setBox(pouch, "theirs", "stop"),
    () => exposeApp(pouch, "app.example.com", "theirs", 80, "public"),
    () => unexposeApp(pouch, "theirs.example.com"),
  ])
    await assert.rejects(use, { status: 404 });
  assert.deepEqual(changes, []);
  await unexposeApp(pouch, "mine.example.com");
  await deleteBox(pouch, "mine");
  assert.deepEqual(changes, ["DELETE /api/apps/mine.example.com", "DELETE /api/boxes/mine"]);
});
