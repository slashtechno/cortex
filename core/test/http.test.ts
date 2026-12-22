import { expect, test } from "bun:test";
import { rig } from "./helpers.ts";

test("only known hosts are served, and state-changing requests need Cortex's own origin", async () => {
  const r = rig([]);
  const post = (origin: string) => r.api.request("http://localhost/api/auth/logout", { method: "POST", headers: { host: "localhost", origin } });
  expect((await post("https://evil.example")).status).toBe(403);
  // Another program's page on this host carries the session cookie too.
  expect((await post("http://localhost:3000")).status).toBe(403);
  expect((await post("http://localhost")).status).toBe(204);
  // A rebinding page: its own name in both Host and Origin, resolved to this machine.
  expect((await r.api.request("http://attacker.example/api/health/live", { headers: { host: "attacker.example:8792" } })).status).toBe(421);
  expect((await r.api.request("http://localhost/api/health/live", { headers: { host: "localhost:5173" } })).status).toBe(200);
  r.close();
});

test("readiness reports the database and the box", async () => {
  const r = rig([]);
  const ok = await r.api.request("http://localhost/api/health/ready", { headers: { host: "localhost" } });
  expect(await ok.json()).toEqual({ ok: true, database: true, box: true });
  r.box.listeners = async () => {
    throw new Error("down");
  };
  const down = await r.api.request("http://localhost/api/health/ready", { headers: { host: "localhost" } });
  expect(down.status).toBe(503);
  expect(await down.json()).toMatchObject({ box: false });
  r.close();
});
