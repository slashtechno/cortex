// Apps: kept jobs restart after the box does and run until stopped, each on its own port; any task manages one by name; a port in the box opens at its own hostname, which core routes to the box and its API never answers.
import { expect, test } from "bun:test";
import { pendingAction, rig, settled, signIn, waiting } from "./helpers.ts";
import { fakeReviewer } from "../src/adapters/fake/web.ts";
import { createApi } from "../src/http/index.ts";
import { HOME_PROJECT } from "../src/store/index.ts";

async function withApp(o: { now?: () => number; reviewer?: ReturnType<typeof fakeReviewer> } = {}, replies: Parameters<typeof rig>[0] = []) {
  const r = rig(replies, o);
  const call = await signIn(r);
  const t = r.store.createTask({ model: "fake" });
  const job = await r.jobs.start(t, { id: "j_app00001", command: "python3 -m http.server 8000", cwd: `projects/home/${t.id}`, app: { name: "notes", port: 8000 } });
  return { r, call, t, job };
}

test("a kept job restarts after the box restarts, backs off while it keeps crashing, and starts no run", async () => {
  let at = Date.parse("2026-12-05T10:00:00Z");
  const { r, job, t } = await withApp({ now: () => at });
  await using _ = r;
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
});

test("an app answers only when something listens on its port beyond localhost, and a box that cannot tell is not a no", async () => {
  const { r, job } = await withApp();
  await using _ = r;
  const at = async (listening: typeof r.box.listening) => {
    r.box.listening = listening;
    return r.jobs.answers(job, AbortSignal.abort());
  };
  const on = (port: number, address: string) => [{ port, address, pid: 10, owner: null }];
  expect([await at(on(8000, "0.0.0.0")), await at(on(8000, "127.0.0.1")), await at(on(5173, "0.0.0.0")), await at([]), await at(null)]).toEqual([true, false, false, false, null]);
});

test("an app its own task replaces or deletes no longer shows as running, and is not said to be the user's doing", async () => {
  const start = { text: "", calls: [{ tool: "bash", args: { command: "bun serve", name: "site" } }] };
  const { r } = await withApp({}, [start, start, { text: "", calls: [{ tool: "job", args: { action: "delete", app: "site" } }] }, { text: "deleted" }]);
  await using _ = r;
  const t = r.store.createTask({ model: "fake", mode: "auto" });
  r.send(t.id, "try the site twice, then delete it");
  const v = await settled(r.store, t.id);
  expect(v.items.flatMap((i) => (i.kind === "tool" && i.tool === "bash" ? [i.job?.state] : []))).toEqual(["stopped", "stopped"]);
  expect(JSON.stringify(r.store.events(t.id))).not.toContain("by the user");
});

test("an app is not stopped by its job id, which would go around the approval Strict asks for", async () => {
  await using r = rig([{ text: "", calls: [{ tool: "job", args: { action: "stop", id: "j_app00001" } }] }, { text: "ok" }]);
  const t = r.store.createTask({ model: "fake", mode: "strict" });
  r.store.createJob({ id: "j_app00001", projectId: t.projectId, taskId: t.id, command: "bun serve", app: { name: "site", port: 9000 } });
  r.send(t.id, "stop the site");
  const v = await settled(r.store, t.id);
  expect(v.items.find((i) => i.kind === "tool")).toMatchObject({ state: "error", output: expect.stringContaining("site") });
  expect(r.store.job("j_app00001")?.state).toBe("running");
});

test("another task stops and starts an app by name: Strict asks, Auto runs, and the app's own task gets a notice but no run", async () => {
  const app = (action: string) => ({ text: "", calls: [{ tool: "job", args: { action, app: "notes" } }] });
  const { r, call, job, t } = await withApp({}, [app("stop"), { text: "stopped" }, app("read"), app("start"), { text: "started" }]);
  await using _ = r;
  const strict = r.store.createTask({ model: "fake", mode: "strict" });
  r.send(strict.id, "stop the notes app");
  const v = await waiting(r.store, strict.id);
  expect(v.items.find((i) => i.kind === "tool")).toMatchObject({ gate: { verdict: "ask", reason: "Strict asks before every change to an app." } });
  r.runner.decide(pendingAction(v), "approve");
  await settled(r.store, strict.id);
  expect(r.store.job(job.id)).toMatchObject({ state: "stopped", stopReason: "task", keep: true });
  expect(r.store.liveRun(t.id)).toBeNull();
  expect(await (await call("GET", "/apps")).json()).toMatchObject([{ name: "notes", state: "stopped", url: "http://p8000.localhost" }]);

  // Start gives it the project it was moved to.
  const garden = await r.projects.create("Garden");
  expect(await (await call("POST", "/apps/move", { ids: [job.id], projectId: garden.id })).json()).toEqual({ count: 1, failed: [] });
  const auto = r.store.createTask({ model: "fake", mode: "auto" });
  r.send(auto.id, "start it again");
  const a = await settled(r.store, auto.id);
  expect(a.items.find((i) => i.kind === "tool")).toMatchObject({ state: "ok" });
  expect(r.store.job(job.id)?.state).toBe("running");
  expect(r.box.restarts.at(-1)).toMatchObject({ id: job.id, cwd: "apps/notes", projectId: garden.id });

  // Several at once from Tasks: Stop skips what is stopped, Delete removes each.
  expect(await (await call("POST", "/apps/bulk", { action: "stop", ids: [job.id, "j_none0001"] })).json()).toEqual({ count: 1, failed: [] });
  expect(await (await call("POST", "/apps/bulk", { action: "delete", ids: [job.id] })).json()).toEqual({ count: 1, failed: [] });
  expect(r.store.job(job.id)).toBeNull();
});

test("an app outlives its task and its project, with its folder and process; another task may then replace it", async () => {
  await using r = rig([]);
  const garden = await r.projects.create("Garden");
  const task = () => r.store.createTask({ model: "fake", projectId: garden.id });
  const [t, u] = [task(), task()];
  const start = (by: typeof t, id: string, name: string, port: number) => r.jobs.start(by, { id, command: "bun serve", cwd: "elsewhere", app: { name, port } });
  const notes = await start(t, "j_app00001", "notes", 20_001);
  const herbs = await start(u, "j_app00002", "herbs", 20_002);
  await r.jobs.start(t, { id: "j_dev00001", command: "bun dev", cwd: "." });
  await r.box.fs({ op: "write", cwd: "apps/notes", path: "notes.db", content: "mine" });
  expect(await r.lifecycle.impact({ tasks: [t.id] })).toMatchObject({ apps: ["notes"], runningJobs: 1 });
  await r.lifecycle.delete({ tasks: [t.id] });
  expect((await r.lifecycle.impact({ projects: [garden.id] })).apps.sort()).toEqual(["herbs", "notes"]);
  await r.lifecycle.delete({ projects: [garden.id] });
  for (const id of [notes.id, herbs.id]) expect(r.store.job(id)).toMatchObject({ taskId: null, projectId: HOME_PROJECT, state: "running" });
  expect([...r.box.boxJobs.values()].filter((j) => j.running).map((j) => j.id)).toEqual([notes.id, herbs.id]);

  expect(await r.jobs.makeRoom(r.store.createTask({ model: "fake" }), "notes")).toMatchObject({ app: { name: "notes", port: 20_001 } });
  expect(r.box.files.get("apps/notes/notes.db")).toBeDefined();
});

test("what a child task made is its parent's own: it may replace the app, and another task may not", async () => {
  await using r = rig([]);
  const parent = r.store.createTask({ model: "fake" });
  const child = r.store.createTask({ model: "fake", kind: "child", parentId: parent.id });
  await r.jobs.start(child, { id: "j_app00001", command: "bun serve", cwd: ".", app: { name: "notes", port: 20_001 } });
  expect(await r.jobs.makeRoom(r.store.createTask({ model: "fake" }), "notes")).toMatchObject({ refused: expect.any(String) });
  expect(await r.jobs.makeRoom(parent, "notes")).toMatchObject({ app: { name: "notes", port: 20_001 } });
});

test("an app's folder goes to Trash with it and not before; a task deleting one it did not make is judged like any kept thing", async () => {
  const { r, job } = await withApp({ reviewer: fakeReviewer(() => true) }, [{ text: "", calls: [{ tool: "job", args: { action: "delete", app: "notes" } }] }, { text: "ok" }]);
  await using _ = r;
  await r.box.fs({ op: "write", cwd: "apps/notes", path: "notes.db", content: "mine" });
  await expect(r.lifecycle.trashFile("apps/notes")).rejects.toThrow("goes with");
  const other = r.store.createTask({ model: "fake", mode: "auto" });
  r.send(other.id, "tidy up");
  const v = await waiting(r.store, other.id);
  expect(v.items.find((i) => i.kind === "tool")).toMatchObject({ gate: { verdict: "ask", by: "reviewer" } });
  r.runner.decide(pendingAction(v), "approve");
  await settled(r.store, other.id);
  expect(r.store.job(job.id)).toBeNull();
  expect(r.box.trashed.map((e) => e.path)).toEqual(["apps/notes"]);
});

test("an app gets a port no other app has, stopped ones included, and nothing listens on; its command is told it on every start", async () => {
  const { r, t } = await withApp();
  await using _ = r;
  // Every port but two is listened on, and a stopped app has one of those.
  r.box.listening = Array.from({ length: 9_998 }, (_, i) => ({ port: 20_002 + i, address: "0.0.0.0", pid: 11, owner: null }));
  r.store.createJob({ id: "j_app00002", projectId: t.projectId, taskId: t.id, command: "bun serve", app: { name: "old", port: 20_000 } });
  await r.jobs.stop("j_app00002", "user");
  const room = await r.jobs.makeRoom(t, " Other");
  expect(room).toEqual({ app: { name: "other", port: 20_001 }, replaced: null });
  if ("refused" in room) return;
  const app = await r.jobs.start(t, { id: "j_app00003", command: "bun serve", cwd: ".", app: room.app });
  expect(r.box.starts.at(-1)?.env).toMatchObject({ PORT: "20001" });
  await r.jobs.stop(app.id, "user");
  await r.jobs.startApp(app.id);
  expect(r.box.restarts.at(-1)?.env).toMatchObject({ PORT: "20001" });
});

test("a task starting its own app's name again replaces it on the same port, unless something else took it; another task's name is refused", async () => {
  const { r, t, job } = await withApp();
  await using _ = r;
  const own = { port: 8000, address: "0.0.0.0", pid: 10, owner: { projectId: t.projectId, taskId: t.id, jobId: job.id } };
  const other = r.store.createTask({ model: "fake" });
  expect(await r.jobs.makeRoom(other, "notes")).toMatchObject({ refused: expect.stringContaining("already named notes") });
  expect(await r.jobs.makeRoom(t, "Not_ok")).toMatchObject({ refused: expect.any(String) });
  expect(r.store.job(job.id)?.keep).toBe(true);
  r.box.listening = [own];
  expect(await r.jobs.makeRoom(t, "notes")).toEqual({ app: { name: "notes", port: 8000 }, replaced: expect.objectContaining({ id: job.id }) });
  expect(r.store.job(job.id)).toBeNull();
  await r.jobs.start(t, { id: "j_app00003", command: "bun serve.ts", cwd: ".", app: { name: "notes", port: 8000 } });
  const moved = await r.jobs.makeRoom(t, "notes");
  expect("app" in moved && moved.app.port).toBeGreaterThanOrEqual(20_000);
});

test("an app's port gets an address from the one this browser uses, and one only the box can reach says so", async () => {
  const { r, t, job, call } = await withApp();
  await using _ = r;
  r.box.listening = [
    { port: 8000, address: "0.0.0.0", pid: 10, owner: { projectId: t.projectId, taskId: t.id, jobId: job.id } },
    { port: 8000, address: "127.0.0.1", pid: 10, owner: { projectId: t.projectId, taskId: t.id, jobId: job.id } },
  ];
  const from = async (host: string) => {
    const headers = { host, cookie: call.cookie };
    return (await (await r.api.request("http://x/api/apps", { headers })).json())[0];
  };
  expect(await from("localhost:8791")).toMatchObject({ url: "http://p8000.localhost:8791", listening: true });
  expect(await from("192.0.2.10:8791")).toMatchObject({ url: "http://p8000.192-0-2-10.sslip.io:8791" });
  r.box.listening = r.box.listening!.slice(1);
  expect(await from("localhost:8791")).toMatchObject({ listening: false });
});

test("core answers no port's hostname, and a page served from one may not change anything in Cortex", async () => {
  const { r, call, job } = await withApp();
  await using _ = r;
  for (const host of ["p8000.localhost:8791", "p8000.192-0-2-10.sslip.io:8791", "p8000.apps.example.com"]) {
    expect((await r.api.request("http://x/api/auth", { headers: { host } })).status).toBe(421);
    expect((await r.api.request("http://x/api/apps", { headers: { host } })).status).toBe(421);
  }
  const from = (origin: string) => r.api.request(`http://localhost/api/apps/${job.id}/stop`, { method: "POST", headers: { host: "localhost", origin } });
  expect((await from("http://p8000.localhost")).status).toBe(403);
  expect((await from("http://p8000.192-0-2-10.sslip.io:8791")).status).toBe(403);
  expect(r.store.job(job.id)!.state).toBe("running");
  expect((await call("POST", `/apps/${job.id}/stop`)).status).toBe(200);
});

test("deleting an app stops it and removes its row; the API never answers on an sslip.io name", async () => {
  await using r = rig([], { hosts: ["localhost", "cortex.192-0-2-10.sslip.io"] });
  const call = await signIn(r);
  const t = r.store.createTask({ model: "fake" });
  const job = await r.jobs.start(t, { id: "j_app00003", command: "bun serve.ts", cwd: ".", app: { name: "notes", port: 8000 } });
  expect((await call("DELETE", `/apps/${job.id}`)).status).toBe(204);
  expect(r.store.job(job.id)).toBeNull();
  expect(r.box.boxJobs.get(job.id)).toBeUndefined();
  expect((await r.api.request("http://x/api/auth", { headers: { host: "cortex.192-0-2-10.sslip.io" } })).status).toBe(421);
});

test("a request naming CORTEX_URL's host was sent over its protocol; any other host's is the request's own", async () => {
  await using r = rig([], { hosts: ["localhost", "cortex.example.com"] });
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
});
