import { afterAll, expect, test } from "bun:test";
import { mockSrcModule } from "../helpers/mockModule.ts";
import { startAuthedServer } from "../helpers/routeServer.ts";

let upstreamOpens = 0;
const upstreamMessages: string[] = [];
const upstream = Bun.serve({
  port: 0,
  fetch(req, srv) {
    return srv.upgrade(req) ? undefined : new Response("no", { status: 400 });
  },
  websocket: {
    open() {
      upstreamOpens++;
    },
    message(_ws, m) {
      upstreamMessages.push(String(m));
    },
  },
});

let release: () => void = () => {};
let gate = new Promise<void>((r) => (release = r));
const armGate = () => {
  gate = new Promise<void>((r) => (release = r));
};

await mockSrcModule("browser/agentBrowser.ts", () => ({
  ensureStream: async () => {
    await gate;
    return { port: upstream.port };
  },
}) as any);
await mockSrcModule("sandbox/manager.ts", () => ({
  ensureSandbox: async () => {
    await gate;
  },
  sandboxUrl: () => `http://127.0.0.1:${upstream.port}`,
}) as any);
process.env.EXEC_TOKEN = "test-exec-token";

const { createSession } = await import("../../src/db/sessions.ts");

const ctx = await startAuthedServer();
afterAll(() => {
  ctx.stop();
  upstream.stop(true);
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function openClient(path: string) {
  const url = `ws://localhost:${ctx.server.port}/api${path}`;
  const ws = new WebSocket(url, { headers: { Cookie: ctx.cookie, Origin: ctx.base } } as any);
  return new Promise<WebSocket>((resolve, reject) => {
    ws.onopen = () => resolve(ws);
    ws.onerror = () => reject(new Error("ws failed"));
  });
}

async function upgradeAttempt(path: string, origin?: string) {
  return fetch(`${ctx.base}/api${path}`, {
    headers: {
      Cookie: ctx.cookie,
      Upgrade: "websocket",
      Connection: "Upgrade",
      "Sec-WebSocket-Version": "13",
      "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==",
      ...(origin ? { Origin: origin } : {}),
    },
  });
}

const sess = createSession({ provider: "p", model: "m" });
const WS_PATHS = [`/browser/ws?session=${sess.id}`, `/sessions/${sess.id}/terminal/ws`];

for (const path of WS_PATHS) {
  test(`${path.split("?")[0]!.replace(sess.id, ":id")} rejects a missing or foreign Origin`, async () => {
    expect((await upgradeAttempt(path)).status).toBe(403);
    expect((await upgradeAttempt(path, "http://evil.example")).status).toBe(403);
  });
}

test("closing the browser socket during setup does not leave an upstream connection", async () => {
  armGate();
  upstreamOpens = 0;
  const ws = await openClient(WS_PATHS[0]!);
  ws.close();
  await sleep(150);
  release();
  await sleep(300);
  expect(upstreamOpens).toBe(0);
});

test("closing the terminal socket during setup does not leave an upstream connection", async () => {
  armGate();
  upstreamOpens = 0;
  const ws = await openClient(WS_PATHS[1]!);
  ws.close();
  await sleep(150);
  release();
  await sleep(300);
  expect(upstreamOpens).toBe(0);
});

test("terminal size is clamped before it reaches the sandbox", async () => {
  armGate();
  release();
  upstreamMessages.length = 0;
  const ws = await openClient(`/sessions/${sess.id}/terminal/ws?cols=1e9&rows=-5`);
  for (let i = 0; i < 20 && upstreamMessages.length === 0; i++) await sleep(50);
  ws.close();
  const init = JSON.parse(upstreamMessages[0]!);
  expect(init.cols).toBeLessThanOrEqual(500);
  expect(init.rows).toBeGreaterThanOrEqual(1);
});
