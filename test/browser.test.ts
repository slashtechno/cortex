import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { WebSocket } from "ws";
import { addUser } from "../server/auth/users.ts";
import { answerBrowser } from "../server/connections/browser.ts";
import { addConnection } from "../server/connections/store.ts";
import { addSession, listItems } from "../server/sessions/store.ts";
import { useTool } from "../server/tools/approvals.ts";

test("a site waits for the user's own browser, and only the session that asked hears of it", async () => {
  const server = createServer().on("upgrade", answerBrowser).listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = `ws://127.0.0.1:${(server.address() as AddressInfo).port}/api/browser/`;
  const user_id = addUser("robin").id;
  addConnection(user_id, { name: "My browser", kind: "browser", data: { secret: "right" } });
  const start = () =>
    addSession({ user_id, title: "", box: "b", folder: "/", account_id: null, model: "m", mode: "auto" });
  const [session, other] = [start(), start()];

  await assert.rejects(once(new WebSocket(`${address}wrong`), "open"));
  const extension = new WebSocket(`${address}right`);
  extension.on("message", (data) => {
    const { id } = JSON.parse(String(data));
    if (id) extension.send(JSON.stringify({ id, error: "NOT ALLOWED shop.example.com" }));
  });
  await once(extension, "open");
  const opening = useTool(session, "my_browser_open", { url: "https://shop.example.com" });
  await assert.rejects(opening, /has not allowed shop\.example\.com/);
  assert.equal(listItems(session.id).length, 0);

  extension.send(JSON.stringify({ allowed: "shop.example.com" }));
  while (listItems(session.id).length === 0) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.match(JSON.stringify(listItems(session.id)[0]), /shop\.example\.com is now allowed/);
  assert.equal(listItems(other.id).length, 0);
  extension.terminate();
  server.close();
});
