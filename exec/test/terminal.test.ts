// Covers exec/src/terminal.ts's PTY registry end to end through the real /terminal/ws route —
// spawn, reattach-with-replay, shared-attach broadcast, and the explicit close endpoint. Doesn't
// touch Docker or app/src/routes/terminalWs.ts's proxy layer; that's covered by hand (see
// claude-plans/compiled-munching-wombat.md) since it needs a real sandbox container.
import { afterAll, afterEach, expect, test } from "bun:test";
import { websocket } from "hono/bun";

process.env.EXEC_TOKEN = "test-exec-token";
const { default: execApp } = await import("../src/index.ts");

const server = Bun.serve({ port: 0, fetch: execApp.fetch, websocket });
const wsUrl = (sessionId: string) => `ws://localhost:${server.port}/terminal/ws?session=${sessionId}`;
const authOpts = { headers: { Authorization: "Bearer test-exec-token" } } as any;

afterAll(() => {
  server.stop(true);
});

function connect(sessionId: string): { ws: WebSocket; messages: string[] } {
  const ws = new WebSocket(wsUrl(sessionId), authOpts);
  ws.binaryType = "arraybuffer";
  const messages: string[] = [];
  const decoder = new TextDecoder();
  ws.addEventListener("message", (evt) => {
    messages.push(typeof evt.data === "string" ? evt.data : decoder.decode(evt.data as ArrayBuffer));
  });
  return { ws, messages };
}

function waitFor(getText: () => string, needle: string, timeoutMs = 5000): Promise<void> {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const check = () => {
      if (getText().includes(needle)) return resolve();
      if (Date.now() - start > timeoutMs) return reject(new Error(`timed out waiting for ${JSON.stringify(needle)}`));
      setTimeout(check, 50);
    };
    check();
  });
}

const opened = (ws: WebSocket) => new Promise<void>((resolve) => (ws.onopen = () => resolve()));

const activeSockets: WebSocket[] = [];
afterEach(() => {
  for (const ws of activeSockets.splice(0)) ws.close();
});

test("spawns a shell and relays command output back over the WS", async () => {
  const sessionId = `t-${crypto.randomUUID()}`;
  const { ws, messages } = connect(sessionId);
  activeSockets.push(ws);
  await opened(ws);
  ws.send(JSON.stringify({ type: "init", cwd: "/tmp", cols: 80, rows: 24 }));

  const chunks = messages;
  await waitFor(() => chunks.join(""), "$"); // prompt appears once the shell is up

  ws.send(new TextEncoder().encode("echo TERMINAL-TEST-1\r"));
  await waitFor(() => chunks.join(""), "TERMINAL-TEST-1");
});

test("a second connection reattaches to the SAME shell: gets replay buffer, then live shared output", async () => {
  const sessionId = `t-${crypto.randomUUID()}`;
  const a = connect(sessionId);
  activeSockets.push(a.ws);
  await opened(a.ws);
  a.ws.send(JSON.stringify({ type: "init", cwd: "/tmp", cols: 80, rows: 24 }));
  const aChunks = a.messages;
  await waitFor(() => aChunks.join(""), "$");

  a.ws.send(new TextEncoder().encode("echo FROM-A\r"));
  await waitFor(() => aChunks.join(""), "FROM-A");
  a.ws.close();

  // No init frame at all — a raw client attaching without ever spawning, covers the onOpen
  // auto-attach path independently of the init handler's.
  const b = connect(sessionId);
  activeSockets.push(b.ws);
  await opened(b.ws);
  const bChunks = b.messages;

  // Replay buffer includes what A already saw, without re-running anything.
  await waitFor(() => bChunks.join(""), "FROM-A");

  b.ws.send(new TextEncoder().encode("echo FROM-B\r"));
  await waitFor(() => bChunks.join(""), "FROM-B");
});

test("a reconnect that DOES send init (the real app's behavior) gets the replay buffer exactly once, not twice", async () => {
  const sessionId = `t-${crypto.randomUUID()}`;
  const a = connect(sessionId);
  activeSockets.push(a.ws);
  await opened(a.ws);
  a.ws.send(JSON.stringify({ type: "init", cwd: "/tmp", cols: 80, rows: 24 }));
  const aChunks = a.messages;
  await waitFor(() => aChunks.join(""), "$");
  a.ws.close();

  // app/src/routes/terminalWs.ts always sends init on every connection, fresh spawn or
  // reattach — getOrCreateTerminal is idempotent for the PTY itself, but onOpen's own
  // auto-attach (above) and this init handler's must not BOTH call attach() for one connection,
  // or the client gets the replay buffer written twice.
  const b = connect(sessionId);
  activeSockets.push(b.ws);
  await opened(b.ws);
  b.ws.send(JSON.stringify({ type: "init", cwd: "/tmp", cols: 80, rows: 24 }));
  const bChunks = b.messages;
  await waitFor(() => bChunks.join(""), "$");
  // onOpen's own auto-attach (synchronous, fires as soon as the connection is accepted) sends the
  // buffer immediately, satisfying the waitFor above well before the async `init` round-trip
  // completes — so a genuine settle delay here is load-bearing, not padding: without it, a
  // duplicate send from the init handler wouldn't have arrived yet and this assertion would pass
  // whether or not the bug is present.
  await new Promise((r) => setTimeout(r, 500));

  const text = bChunks.join("");
  const occurrences = text.split("no job control in this shell").length - 1;
  expect(occurrences).toBe(1);
});

test("two simultaneously attached sockets share one shell: both see each other's output", async () => {
  const sessionId = `t-${crypto.randomUUID()}`;
  const a = connect(sessionId);
  activeSockets.push(a.ws);
  await opened(a.ws);
  a.ws.send(JSON.stringify({ type: "init", cwd: "/tmp", cols: 80, rows: 24 }));
  const aChunks = a.messages;
  await waitFor(() => aChunks.join(""), "$");

  const b = connect(sessionId);
  activeSockets.push(b.ws);
  await opened(b.ws);
  const bChunks = b.messages;

  a.ws.send(new TextEncoder().encode("echo SHARED-OUTPUT\r"));
  await waitFor(() => aChunks.join(""), "SHARED-OUTPUT");
  await waitFor(() => bChunks.join(""), "SHARED-OUTPUT");
});

test("POST /terminal/close kills the shell — a subsequent connect gets a fresh one, not a replay", async () => {
  const sessionId = `t-${crypto.randomUUID()}`;
  const a = connect(sessionId);
  activeSockets.push(a.ws);
  await opened(a.ws);
  a.ws.send(JSON.stringify({ type: "init", cwd: "/tmp", cols: 80, rows: 24 }));
  const aChunks = a.messages;
  await waitFor(() => aChunks.join(""), "$");
  a.ws.send(new TextEncoder().encode("echo BEFORE-CLOSE\r"));
  await waitFor(() => aChunks.join(""), "BEFORE-CLOSE");

  const closeRes = await fetch(`http://localhost:${server.port}/terminal/close?session=${sessionId}`, {
    method: "POST",
    headers: authOpts.headers,
  });
  expect(closeRes.status).toBe(200);

  const b = connect(sessionId);
  activeSockets.push(b.ws);
  await opened(b.ws);
  b.ws.send(JSON.stringify({ type: "init", cwd: "/tmp", cols: 80, rows: 24 }));
  const bChunks = b.messages;
  await waitFor(() => bChunks.join(""), "$");
  expect(bChunks.join("")).not.toContain("BEFORE-CLOSE");
});
