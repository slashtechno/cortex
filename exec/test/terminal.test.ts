// Covers exec/src/terminal.ts's PTY registry through the real /terminal/ws route: spawn, reattach
// with replay, shared attach, the close endpoint, and bearer auth on the upgrade.
import { afterAll, afterEach, expect, test } from "bun:test";
import { websocket } from "hono/bun";
import { AUTH, INIT, closeTerminals, connect as rawConnect, count, runMarker, waitFor } from "./terminalHelpers.ts";

process.env.EXEC_TOKEN = "test-exec-token";
const { default: execApp } = await import("../src/index.ts");

const server = Bun.serve({ port: 0, fetch: execApp.fetch, websocket });

const sessionIds: string[] = [];
afterAll(async () => {
  await closeTerminals(server.port, sessionIds);
  server.stop(true);
});

const activeSockets: WebSocket[] = [];
afterEach(() => {
  for (const ws of activeSockets.splice(0)) ws.close();
});

function connect(sessionId: string) {
  const c = rawConnect(server.port, sessionId);
  activeSockets.push(c.ws);
  return c;
}

const newSession = () => {
  const id = `t-${crypto.randomUUID()}`;
  sessionIds.push(id);
  return id;
};

test("spawns a shell and relays command output back over the WS", async () => {
  const { ws, messages, opened } = connect(newSession());
  await opened;
  ws.send(INIT);
  await runMarker(ws, () => messages.join(""), "SPAWN");
});

test("a second connection reattaches to the SAME shell: gets replay buffer, then live shared output", async () => {
  const sessionId = newSession();
  const a = connect(sessionId);
  await a.opened;
  a.ws.send(INIT);
  const markerA = await runMarker(a.ws, () => a.messages.join(""), "FROMA");
  a.ws.close();

  // No init frame: covers the onOpen auto-attach path independently of the init handler's.
  const b = connect(sessionId);
  await b.opened;
  await waitFor(() => b.messages.join(""), markerA);
  await runMarker(b.ws, () => b.messages.join(""), "FROMB");
});

test("a reconnect that sends init (as the real app does) gets the replay buffer once, not twice", async () => {
  const sessionId = newSession();
  const a = connect(sessionId);
  await a.opened;
  a.ws.send(INIT);
  const marker = await runMarker(a.ws, () => a.messages.join(""), "REPLAY");
  a.ws.close();

  const b = connect(sessionId);
  await b.opened;
  b.ws.send(INIT);
  await waitFor(() => b.messages.join(""), marker);
  // Frames arrive in order, so once this later command's output is seen, a duplicate replay triggered by init would already be in.
  await runMarker(b.ws, () => b.messages.join(""), "AFTER");
  expect(count(b.messages.join(""), marker)).toBe(1);
});

test("two simultaneously attached sockets share one shell: both see each other's output", async () => {
  const sessionId = newSession();
  const a = connect(sessionId);
  await a.opened;
  a.ws.send(INIT);
  await runMarker(a.ws, () => a.messages.join(""), "READY");

  const b = connect(sessionId);
  await b.opened;

  const marker = await runMarker(a.ws, () => a.messages.join(""), "SHARED");
  await waitFor(() => b.messages.join(""), marker);
});

test("POST /terminal/close kills the shell: a subsequent connect gets a fresh one, not a replay", async () => {
  const sessionId = newSession();
  const a = connect(sessionId);
  await a.opened;
  a.ws.send(INIT);
  const before = await runMarker(a.ws, () => a.messages.join(""), "BEFORE");

  const closeRes = await fetch(`http://localhost:${server.port}/terminal/close?session=${sessionId}`, {
    method: "POST",
    headers: AUTH.headers,
  });
  expect(closeRes.status).toBe(200);

  const b = connect(sessionId);
  await b.opened;
  b.ws.send(INIT);
  await runMarker(b.ws, () => b.messages.join(""), "FRESH");
  expect(b.messages.join("")).not.toContain(before);
});

test("the terminal upgrade without the bearer token is rejected", async () => {
  const res = await fetch(`http://localhost:${server.port}/terminal/ws?session=x`);
  expect(res.status).toBe(401);

  const ws = new WebSocket(`ws://localhost:${server.port}/terminal/ws?session=x`);
  const opened = await new Promise<boolean>((resolve) => {
    ws.onopen = () => resolve(true);
    ws.onerror = () => resolve(false);
    ws.onclose = () => resolve(false);
  });
  expect(opened).toBe(false);
});
