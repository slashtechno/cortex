import assert from "node:assert/strict";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { Hono } from "hono";
import { WebSocket, WebSocketServer } from "ws";
import { api } from "../server/api.ts";
import { addUser, issueToken } from "../server/auth/users.ts";
import { openSsh } from "../server/boxes/pouch.ts";
import { addConnection } from "../server/connections/store.ts";
import { setSetting } from "../server/db.ts";
import { addSession } from "../server/sessions/store.ts";
import { listen } from "../server/sockets.ts";

const server = listen(new Hono().route("/api", api), 0, "127.0.0.1");
let host: string;
before(async () => {
  if (!server.listening) await once(server, "listening");
  host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());

/** The status of the answer: 101 is an open socket. */
async function tryOpen(path: string, headers: Record<string, string>) {
  const socket = new WebSocket(`ws://${host}/api${path}`, { headers });
  socket.on("error", () => {}); // ending one that was refused
  const opened = once(socket, "open").then(() => 101);
  const refused = once(socket, "unexpected-response").then(([, answer]) => answer.statusCode as number);
  const status = await Promise.race([opened, refused]);
  socket.terminate();
  return status;
}

test("only the user's own page of Cortex opens a terminal or watches a browser", async () => {
  const [robin, sam] = [addUser("robin").id, addUser("sam").id];
  const cookieOf = (user: string) => `cortex=${issueToken(user, "login")}`;
  const session = addSession({
    user_id: robin,
    title: "",
    box: "b",
    folder: "/",
    account_id: null,
    model: "m",
    mode: "auto",
  });
  const own = { cookie: cookieOf(robin), origin: `http://${host}` };
  for (const path of ["/boxes/b/terminal", `/sessions/${session.id}/browser`]) {
    assert.equal(await tryOpen(path, own), 101, path);
    assert.equal(await tryOpen(path, { origin: own.origin }), 401, path);
    assert.equal(await tryOpen(path, { cookie: own.cookie }), 403, path);
    assert.equal(await tryOpen(path, { ...own, origin: "https://example.com" }), 403, path);
    assert.equal(await tryOpen(path, { ...own, origin: "null" }), 403, path);
  }
  const other = { ...own, cookie: cookieOf(sam) };
  assert.equal(await tryOpen(`/sessions/${session.id}/browser`, other), 404);
});

test("a terminal that cannot open says why, and Cortex goes on", async () => {
  const user = addUser("lee").id;
  setSetting(user, "pouch", { url: `http://127.0.0.1:1/${"€".repeat(120)}`, token: "" });
  setSetting(user, "sshKey", { secret: "" });
  const headers = { cookie: `cortex=${issueToken(user, "login")}`, origin: `http://${host}` };
  const page = new WebSocket(`ws://${host}/api/boxes/b/terminal`, { headers });
  const [, reason] = await once(page, "close", { signal: AbortSignal.timeout(2000) });
  assert.match(String(reason), /^Cortex cannot reach pouch/);
});

test("a socket that sends nonsense is hung up on, and Cortex goes on", async () => {
  const user = addUser("kim").id;
  addConnection(user, { name: "My browser", kind: "browser", data: { secret: "token" } });
  const open = async () => {
    const page = new WebSocket(`ws://${host}/api/browser/token`);
    await once(page, "open");
    return page;
  };
  const text = await open();
  text.send("not json");
  await once(text, "close");
  const broken = await open();
  broken.on("error", () => {});
  (broken as unknown as { _socket: NodeJS.WritableStream })._socket.write(Buffer.from([0xff, 0x05, 1, 2, 3]));
  await once(broken, "close");
  const last = await open(); // still answers
  last.terminate();
});

test("a connection to a box closes when pouch hangs up, so the next use makes a new one", async () => {
  const pouch = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await once(pouch, "listening");
  pouch.on("connection", (socket) => socket.close());
  const { port } = pouch.address() as AddressInfo;
  const stream = await openSsh({ url: `http://127.0.0.1:${port}`, token: "" }, "demo");
  await once(stream.resume(), "close", { signal: AbortSignal.timeout(2000) });
  pouch.close();
});
