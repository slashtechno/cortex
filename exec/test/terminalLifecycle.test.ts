// A PTY with no attached socket is torn down after the idle window, and one whose shell exits closes its sockets.
import { afterAll, expect, test } from "bun:test";
import { websocket } from "hono/bun";
import { INIT, closeTerminals, connect, runMarker } from "./terminalHelpers.ts";

process.env.EXEC_TOKEN = "test-exec-token";
const savedIdle = process.env.EXEC_TERMINAL_IDLE_MS;
process.env.EXEC_TERMINAL_IDLE_MS = "300";
const { default: execApp } = await import("../src/index.ts");

const server = Bun.serve({ port: 0, fetch: execApp.fetch, websocket });
const sessionIds: string[] = [];
const newSession = () => {
  const id = `t-${crypto.randomUUID()}`;
  sessionIds.push(id);
  return id;
};
afterAll(async () => {
  await closeTerminals(server.port, sessionIds);
  server.stop(true);
  if (savedIdle === undefined) delete process.env.EXEC_TERMINAL_IDLE_MS;
  else process.env.EXEC_TERMINAL_IDLE_MS = savedIdle;
});

test("a PTY whose last socket dropped is torn down after the idle window", async () => {
  const sessionId = newSession();
  const a = connect(server.port, sessionId);
  await a.opened;
  a.ws.send(INIT);
  const marker = await runMarker(a.ws, () => a.messages.join(""), "IDLE");
  a.ws.close();

  await new Promise((r) => setTimeout(r, 1000));

  const b = connect(server.port, sessionId);
  await b.opened;
  b.ws.send(INIT);
  await runMarker(b.ws, () => b.messages.join(""), "NEW");
  expect(b.messages.join("")).not.toContain(marker);
  b.ws.close();
});

test("a shell that exits on its own closes the attached socket", async () => {
  const { ws, messages, opened } = connect(server.port, newSession());
  await opened;
  ws.send(INIT);
  await runMarker(ws, () => messages.join(""), "LIVE");
  const closed = new Promise<number>((resolve) => ws.addEventListener("close", (e) => resolve(e.code)));
  ws.send(new TextEncoder().encode("exit\r"));
  expect(await Promise.race([closed, new Promise((r) => setTimeout(() => r(-1), 5000))])).not.toBe(-1);
});
