// Apps: kept jobs restart after the box does and run until stopped; any task manages one by name; a port in the box opens at its own hostname, which core routes to the box and its API never answers.
import { expect, test } from "bun:test";
import { pendingAction, rig, settled, signIn, waiting } from "./helpers.ts";
import { createApi } from "../src/http/index.ts";

async function withApp(o: { now?: () => number } = {}, replies: Parameters<typeof rig>[0] = []) {
  const r = rig(replies, o);
  const call = await signIn(r);
  const t = r.store.createTask({ model: "fake" });
  const { job } = await r.jobs.start(t, { id: "j_app00001", command: "python3 -m http.server 8000", cwd: `projects/home/${t.id}` });
  r.jobs.keep(job.id, { name: "notes", port: 8000 });
  return { r, call, t, job };
}

test("a kept job restarts after the box restarts, backs off while it keeps crashing, and starts no run", async () => {
  let at = Date.parse("2026-12-05T10:00:00Z");
  const { r, job, t } = await withApp({ now: () => at });
  at += 60 * 60_000;
  r.box.restartBox();
  await r.jobs.sync();
  expect(r.box.restarts.map((x) => x.id)).toEqual([job.id]);
  expect(r.store.job(job.id)).toMatchObject({ state: "running", restarts: 1, keep: true });

  // It dies again at once: the next start waits 5 s.
  r.box.endJob(job.id, 1);
  await r.jobs.sync();
  expect(r.box.restarts).toHaveLength(1);
  at += 5_000;
  await r.jobs.sync();
  expect(r.box.restarts).toHaveLength(2);
  expect(r.store.job(job.id)!.restarts).toBe(2);
  expect(r.store.liveRun(t.id)).toBeNull();
  r.close();
});

test("another task stops and starts an app by name: Strict asks, Auto runs, and the app's own task gets a notice but no run", async () => {
  const app = (action: string) => ({ text: "", calls: [{ tool: "job", args: { action, app: "notes" } }] });
  const { r, call, job, t } = await withApp({}, [app("stop"), { text: "stopped" }, app("read"), app("start"), { text: "started" }]);
  const strict = r.store.createTask({ model: "fake", mode: "strict" });
  r.send(strict.id, "stop the notes app");
  const v = await waiting(r.store, strict.id);
  expect(v.items.find((i) => i.kind === "tool")).toMatchObject({ gate: { verdict: "ask", reason: "Strict asks before every change to an app." } });
  r.runner.decide(pendingAction(v), "approve");
  await settled(r.store, strict.id);
  expect(r.store.job(job.id)).toMatchObject({ state: "stopped", stopReason: "task", keep: true });
  expect(r.store.liveRun(t.id)).toBeNull();
  expect(await (await call("GET", "/apps")).json()).toMatchObject([{ name: "notes", state: "stopped", url: "http://p8000.localhost" }]);

  // A stopped app's task may move; Start runs it where the task is now.
  const garden = await r.projects.create("Garden");
  await r.projects.moveTask(t.id, garden.id);
  const auto = r.store.createTask({ model: "fake", mode: "auto" });
  r.send(auto.id, "start it again");
  const a = await settled(r.store, auto.id);
  // Its log may hold what a command given secrets printed, so only its own task reads it.
  expect(a.items.find((i) => i.kind === "tool")).toMatchObject({ state: "error", output: expect.stringContaining("only that task reads its output") });
  expect(r.store.job(job.id)?.state).toBe("running");
  expect(r.box.restarts.at(-1)).toMatchObject({ id: job.id, cwd: `projects/garden/${t.id}`, projectId: garden.id });

  // Several at once from Tasks: Stop skips what is stopped, Delete removes each.
  expect(await (await call("POST", "/apps/bulk", { action: "stop", ids: [job.id, "j_none0001"] })).json()).toEqual({ count: 1, failed: [] });
  expect(await (await call("POST", "/apps/bulk", { action: "delete", ids: [job.id] })).json()).toEqual({ count: 1, failed: [] });
  expect(r.store.job(job.id)).toBeNull();
  r.close();
});

test("names and ports are checked: a short label, unique, never the box's own port", async () => {
  const { r, t } = await withApp();
  const { job: other } = await r.jobs.start(t, { id: "j_app00002", command: "bun serve.ts", cwd: "." });
  expect(r.jobs.checkApp({ name: "notes", port: 9000 })).toContain("Delete it under Apps in Tasks");
  expect(r.jobs.checkApp({ name: "Not_ok", port: 9000 })).toContain("lowercase");
  expect(r.jobs.checkApp({ name: "other", port: 8793 })).toContain("cannot be an app's port");
  expect(r.jobs.checkApp({ name: "other", port: 8000 })).toContain("already uses port 8000");
  // Its own task is told to reuse the name rather than pick a new port.
  expect(r.jobs.checkApp({ name: "other", port: 8000 }, undefined, t.id)).toContain("Start it with name notes to replace it");
  expect(r.jobs.keep(other.id, { name: "other", port: 9000 }).name).toBe("other");
  r.close();
});

test("a task starting its own app's name again replaces it; a port held elsewhere is refused, naming what the task can stop itself", async () => {
  const { r, t, job } = await withApp();
  const { job: dev } = await r.jobs.start(t, { id: "j_dev00001", command: "bun dev", cwd: "." });
  const own = { projectId: t.projectId, taskId: t.id };
  r.box.listening = [
    { port: 8000, address: "0.0.0.0", pid: 10, owner: { ...own, jobId: job.id } },
    { port: 9000, address: "0.0.0.0", pid: 11, owner: null },
    { port: 9001, address: "0.0.0.0", pid: 12, owner: { ...own, jobId: dev.id } },
    { port: 9002, address: "0.0.0.0", pid: 13, owner: { ...own, jobId: "j_ended001" } },
  ];
  expect(await r.jobs.makeRoom(t.id, { name: "notes", port: 9000 })).toEqual({ refused: "Port 9000 is already in use by another program. Choose another port." });
  expect(await r.jobs.makeRoom(t.id, { name: "notes", port: 9001 })).toMatchObject({ refused: expect.stringContaining(`this task's job ${dev.id}. Stop it with job`) });
  expect(await r.jobs.makeRoom(t.id, { name: "notes", port: 9002 })).toMatchObject({ refused: expect.stringContaining("Stop it with kill 13") });
  expect(r.store.job(job.id)?.keep).toBe(true);
  // The old app's own port is free to take over.
  expect(await r.jobs.makeRoom(t.id, { name: "notes", port: 8000 })).toEqual({ replaced: "notes" });
  expect(r.store.job(job.id)).toBeNull();
  const other = r.store.createTask({ model: "fake" });
  r.box.listening = [];
  await r.jobs.start(t, { id: "j_app00003", command: "bun serve.ts", cwd: "." });
  r.jobs.keep("j_app00003", { name: "notes", port: 8001 });
  expect(await r.jobs.makeRoom(other.id, { name: "notes", port: 8002 })).toMatchObject({ refused: expect.stringContaining("already named notes") });
  r.close();
});

test("an app's port and any port a task has open get an address from the one this browser uses, with no sign-in of their own", async () => {
  const { r, t, job, call } = await withApp();
  r.box.listening = [
    { port: 8000, address: "0.0.0.0", pid: 10, owner: { projectId: t.projectId, taskId: t.id, jobId: job.id } },
    { port: 5173, address: "0.0.0.0", pid: 11, owner: { projectId: t.projectId, taskId: t.id } },
    { port: 8793, address: "0.0.0.0", pid: 1, owner: null },
  ];
  const login = await r.api.request("http://localhost/api/auth/login", {
    method: "POST",
    headers: { host: "localhost", "content-type": "application/json" },
    body: JSON.stringify({ password: "pw" }),
  });
  const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
  const from = async (host: string) => {
    const headers = { host, cookie };
    const activity = await (await r.api.request("http://x/api/activity", { headers })).json();
    const apps = await (await r.api.request("http://x/api/apps", { headers })).json();
    return [...activity.listeners.map((l: { url: string }) => l.url), apps[0].url];
  };
  // The box daemon's own port is never listed.
  expect(await from("localhost:8791")).toEqual(["http://p8000.localhost:8791", "http://p5173.localhost:8791", "http://p8000.localhost:8791"]);
  expect(await from("192.0.2.10:8791")).toEqual(["http://p8000.192-0-2-10.sslip.io:8791", "http://p5173.192-0-2-10.sslip.io:8791", "http://p8000.192-0-2-10.sslip.io:8791"]);
  expect((await call("GET", "/apps")).status).toBe(200);
  r.close();
});

test("core answers no port's hostname, and a page served from one may not change anything in Cortex", async () => {
  const { r, call, job } = await withApp();
  for (const host of ["p8000.localhost:8791", "p8000.192-0-2-10.sslip.io:8791", "p8000.apps.example.com"]) {
    expect((await r.api.request("http://x/api/auth", { headers: { host } })).status).toBe(421);
    expect((await r.api.request("http://x/api/apps", { headers: { host } })).status).toBe(421);
  }
  const from = (origin: string) => r.api.request(`http://localhost/api/apps/${job.id}/stop`, { method: "POST", headers: { host: "localhost", origin } });
  expect((await from("http://p8000.localhost")).status).toBe(403);
  expect((await from("http://p8000.192-0-2-10.sslip.io:8791")).status).toBe(403);
  expect(r.store.job(job.id)!.state).toBe("running");
  expect((await call("POST", `/apps/${job.id}/stop`)).status).toBe(200);
  r.close();
});

test("the health checks refuse a Host Cortex does not serve", async () => {
  const r = rig([]);
  for (const p of ["live", "ready"]) expect((await r.api.request(`http://x/api/health/${p}`, { headers: { host: "evil.example" } })).status).toBe(421);
  r.close();
});

test("deleting an app stops it and removes its row; the API never answers on an sslip.io name", async () => {
  const r = rig([], { hosts: ["localhost", "cortex.192-0-2-10.sslip.io"] });
  const call = await signIn(r);
  const t = r.store.createTask({ model: "fake" });
  const { job } = await r.jobs.start(t, { id: "j_app00003", command: "bun serve.ts", cwd: "." });
  r.jobs.keep(job.id, { name: "notes", port: 8000 });
  expect((await call("DELETE", `/apps/${job.id}`)).status).toBe(204);
  expect(r.store.job(job.id)).toBeNull();
  expect(r.box.boxJobs.get(job.id)).toBeUndefined();
  expect((await r.api.request("http://x/api/auth", { headers: { host: "cortex.192-0-2-10.sslip.io" } })).status).toBe(421);
  r.close();
});

test("a request naming CORTEX_URL's host was sent over its protocol; any other host's is the request's own", async () => {
  const r = rig([], { hosts: ["localhost", "cortex.example.com"] });
  await signIn(r);
  const api = createApi({ hosts: new Set(["localhost", "cortex.example.com"]), ...r, deltas: new Map(), onDelta: new Set(), sites: [new URL("https://cortex.example.com")], sleep: async () => {} });
  const peer = { requestIP: () => ({ address: "172.20.0.2" }) };
  const login = (host: string) => api.request("http://x/api/auth/login", { method: "POST", headers: { host, "content-type": "application/json" }, body: JSON.stringify({ password: "pw" }) }, peer);
  // Behind a proxy that ends HTTPS: the __Host- cookie, and the address passkeys and app links use.
  const secure = (await login("cortex.example.com")).headers.get("set-cookie")!;
  expect(secure).toStartWith("__Host-cortex_session=");
  expect(secure).toContain("Secure");
  const access = async (host: string, cookie: string) =>
    (await (await api.request("http://x/api/access", { headers: { host, cookie } }, peer)).json()) as { cortex: { url: string; proto: string }; reduced: boolean };
  expect((await access("cortex.example.com", secure.split(";")[0]!)).cortex).toMatchObject({ url: "https://cortex.example.com", proto: "https" });
  // An IP address stays plain HTTP, even with forwarded headers.
  const plain = (await login("192.0.2.10:8792")).headers.get("set-cookie")!;
  expect(plain).toStartWith("cortex_session=");
  const direct = await api.request("http://x/api/access", { headers: { host: "192.0.2.10:8792", cookie: plain.split(";")[0]!, "x-forwarded-proto": "https" } }, peer);
  const body = (await direct.json()) as { cortex: { proto: string }; reduced: boolean };
  expect(body.cortex.proto).toBe("http");
  expect(body.reduced).toBe(true);
  // An IP address is a host, but a page on another address may not post here.
  const cookie = plain.split(";")[0]!;
  const post = (origin: string) => api.request("http://x/api/auth/logout", { method: "POST", headers: { host: "192.0.2.10:8792", cookie, origin } }, peer);
  expect((await post("http://203.0.113.5")).status).toBe(403);
  expect((await post("http://192.0.2.10:8792")).status).toBeLessThan(300);
  r.close();
});

test("Keep as app marks a running job, refuses a taken name, and 404s an unknown job", async () => {
  const { r, call, t } = await withApp();
  const { job } = await r.jobs.start(t, { id: "j_app00004", command: "bun serve.ts", cwd: "." });
  const taken = await call("POST", `/jobs/${job.id}/app`, { name: "notes", port: 9000 });
  expect(taken.status).toBe(400);
  expect((await taken.json()).error).toContain("An app named notes exists");
  expect((await call("POST", "/jobs/j_none/app", { name: "other", port: 9000 })).status).toBe(404);
  const apps = await (await call("POST", `/jobs/${job.id}/app`, { name: "dash", port: 9000 })).json();
  expect(apps.map((a: { name: string }) => a.name).sort()).toEqual(["dash", "notes"]);
  expect(r.store.job(job.id)).toMatchObject({ keep: true, name: "dash", port: 9000 });
  r.close();
});
