// Apps: kept jobs restart after the box does and stop when they expire; the gateway's forward_auth and the one-time link that signs a browser in.
import { expect, test } from "bun:test";
import { rig, signIn } from "./helpers.ts";
import { createApi } from "../src/http/index.ts";
import { proxyCheck } from "../src/http/peer.ts";

const DAY = 86_400_000;

async function withApp(o: { now?: () => number } = {}) {
  const r = rig([], o);
  const call = await signIn(r);
  const t = r.store.createTask({ model: "fake" });
  const { job } = await r.jobs.start(t, { id: "j_app00001", command: "python3 -m http.server 8000", cwd: `projects/home/${t.id}` });
  r.jobs.keep(job.id, { name: "notes", port: 8000 });
  const gw = (path: string, host: string, cookie?: string) => r.api.request(`http://x/api${path}`, { headers: { host, ...(cookie ? { cookie } : {}) } });
  return { r, call, t, job, gw };
}

async function signedInCookie(a: Awaited<ReturnType<typeof withApp>>, host = "notes.localhost") {
  const { url } = await (await a.call("POST", `/apps/${a.job.id}/open`)).json();
  const token = new URL(url).searchParams.get("token")!;
  const res = await a.gw(`/apps/exchange?token=${token}`, host);
  return { res, token, cookie: res.headers.get("set-cookie")?.split(";")[0] ?? "" };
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

test("an app stops when its time runs out, notes it without a run, and Start gives it a fresh week", async () => {
  let at = Date.parse("2026-12-05T10:00:00Z");
  const { r, call, job, t } = await withApp({ now: () => at });
  expect(r.store.job(job.id)!.expiresAt).toBe(at + 7 * DAY);
  at += 7 * DAY + 1;
  expect(await r.jobs.expire()).toBe(1);
  expect(r.store.job(job.id)).toMatchObject({ state: "stopped", stopReason: "expired", keep: true });
  expect(r.store.liveRun(t.id)).toBeNull();
  const apps = await (await call("GET", "/apps")).json();
  expect(apps).toMatchObject([{ name: "notes", state: "expired", url: "http://notes.localhost" }]);
  const started = await (await call("POST", `/apps/${job.id}/start`)).json();
  expect(started[0]).toMatchObject({ state: "running", expiresAt: at + 7 * DAY });
  r.close();
});

test("names and ports are checked: a hostname label, unique, never the box's own port", async () => {
  const { r, t } = await withApp();
  const { job: other } = await r.jobs.start(t, { id: "j_app00002", command: "bun serve.ts", cwd: "." });
  expect(r.jobs.checkApp({ name: "notes", port: 9000 })).toContain("already named notes");
  expect(r.jobs.checkApp({ name: "Not_ok", port: 9000 })).toContain("lowercase");
  expect(r.jobs.checkApp({ name: "other", port: 8793 })).toContain("cannot be an app's port");
  expect(r.jobs.checkApp({ name: "other", port: 8000 })).toContain("already uses port 8000");
  expect(r.jobs.keep(other.id, { name: "other", port: 9000 }).name).toBe("other");
  r.close();
});

test("forward_auth: an unknown host is 401, a valid app cookie gives the upstream, Cortex's cookie alone is refused", async () => {
  const a = await withApp();
  expect((await a.gw("/apps/auth", "nothing.localhost")).status).toBe(401);
  const unknown = await a.gw("/apps/auth", "example.com");
  expect(unknown.status).toBe(401);
  expect(await unknown.text()).toContain("add <code>example.com</code> to <code>CORTEX_HOSTS</code>");
  // Cortex's session cookie on the app host does not count.
  const login = await a.r.api.request("http://localhost/api/auth/login", {
    method: "POST",
    headers: { host: "localhost", "content-type": "application/json" },
    body: JSON.stringify({ password: "pw" }),
  });
  const cortex = login.headers.get("set-cookie")!.split(";")[0]!;
  expect((await a.gw("/apps/auth", "notes.localhost", cortex)).status).toBe(401);

  const { res, cookie } = await signedInCookie(a);
  expect(res.status).toBe(302);
  expect(res.headers.get("location")).toBe("/");
  expect(res.headers.get("referrer-policy")).toBe("no-referrer");
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(res.headers.get("set-cookie")).toMatch(/^cortex_app=[\w-]+; Max-Age=\d+; Path=\/; HttpOnly; SameSite=Lax$/);

  const ok = await a.gw("/apps/auth", "notes.localhost", `${cortex}; ${cookie}; theme=dark`);
  expect(ok.status).toBe(200);
  expect(ok.headers.get("x-upstream")).toBe("box:8000");
  expect(ok.headers.get("x-app-cookie")).toBe("theme=dark");
  // The cookie belongs to one app's host.
  expect((await a.gw("/apps/auth", "other.localhost", cookie)).status).toBe(401);
  expect((await a.gw("/apps/auth", "notes.192-0-2-10.sslip.io", cookie)).status).toBe(401);

  await a.r.jobs.stop(a.job.id, "user");
  expect((await a.gw("/apps/auth", "notes.localhost", cookie)).status).toBe(503);
  a.r.close();
});

test("a one-time link works once, only on its host, and expires after a minute; an app cookie expires with the session days", async () => {
  let at = Date.parse("2026-12-05T10:00:00Z");
  const a = await withApp({ now: () => at });
  const first = await signedInCookie(a);
  expect(first.res.status).toBe(302);
  expect((await a.gw(`/apps/exchange?token=${first.token}`, "notes.localhost")).status).toBe(401);

  const elsewhere = await signedInCookie(a, "other.localhost");
  expect(elsewhere.res.status).toBe(401);

  const { url } = await (await a.call("POST", `/apps/${a.job.id}/open`)).json();
  at += 61_000;
  expect((await a.gw(`/apps/exchange?token=${new URL(url).searchParams.get("token")}`, "notes.localhost")).status).toBe(401);

  expect((await a.gw("/apps/auth", "notes.localhost", first.cookie)).status).toBe(200);
  at += a.r.settings.get().sessionDays * DAY;
  expect((await a.gw("/apps/auth", "notes.localhost", first.cookie)).status).toBe(401);
  a.r.close();
});

test("the exchange redirects only to a path on the app host", async () => {
  const a = await withApp();
  for (const [next, to] of [
    ["/x?y=1", "/x?y=1"],
    ["//evil.example", "/"],
    ["https://evil.example", "/"],
    ["/\\evil.example", "/"],
  ] as const) {
    const { url } = await (await a.call("POST", `/apps/${a.job.id}/open`)).json();
    const res = await a.gw(`/apps/exchange?token=${new URL(url).searchParams.get("token")}&next=${encodeURIComponent(next)}`, "notes.localhost");
    expect(res.headers.get("location")).toBe(to);
  }
  a.r.close();
});

test("deleting an app stops it, signs browsers out and removes its row; the API never answers on an sslip.io name", async () => {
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

test("X-Forwarded-Proto counts only from the trusted proxy", async () => {
  const r = rig([]);
  await signIn(r);
  // An IP address needs no CORTEX_HOSTS entry.
  const api = createApi({ hosts: new Set(["localhost"]), ...r, deltas: new Map(), onDelta: new Set(), proxy: proxyCheck("gw", async () => ["192.0.2.5"]), sleep: async () => {} });
  const login = await api.request(
    "http://x/api/auth/login",
    { method: "POST", headers: { host: "192.0.2.10", "content-type": "application/json" }, body: JSON.stringify({ password: "pw" }) },
    { requestIP: () => ({ address: "127.0.0.1" }) },
  );
  const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
  // Over HTTPS the session cookie has the __Host- name.
  const both = `${cookie}; __Host-${cookie}`;
  const access = async (peer: string) =>
    (await (await api.request("http://x/api/access", { headers: { host: "192.0.2.10:8792", cookie: both, "x-forwarded-proto": "https" } }, { requestIP: () => ({ address: peer }) })).json()) as {
      cortex: { url: string; proto: string };
      reduced: boolean;
    };
  expect((await access("192.0.2.5")).cortex).toMatchObject({ url: "https://192.0.2.10:8792", proto: "https" });
  const direct = await access("127.0.0.1");
  expect(direct.cortex.proto).toBe("http");
  expect(direct.reduced).toBe(true);
  // An IP address is a host, but a page on another address may not post here.
  const post = (origin: string) => api.request("http://x/api/auth/logout", { method: "POST", headers: { host: "192.0.2.10:8792", cookie, origin } }, { requestIP: () => ({ address: "127.0.0.1" }) });
  expect((await post("http://203.0.113.5")).status).toBe(403);
  expect((await post("http://192.0.2.10:8792")).status).toBeLessThan(300);
  r.close();
});

test("Open as app marks a running job, refuses a taken name, and 404s an unknown job", async () => {
  const { r, call, t } = await withApp();
  const { job } = await r.jobs.start(t, { id: "j_app00004", command: "bun serve.ts", cwd: "." });
  const taken = await call("POST", `/jobs/${job.id}/app`, { name: "notes", port: 9000 });
  expect(taken.status).toBe(400);
  expect((await taken.json()).error).toContain("already named notes");
  expect((await call("POST", "/jobs/j_none/app", { name: "other", port: 9000 })).status).toBe(404);
  const apps = await (await call("POST", `/jobs/${job.id}/app`, { name: "dash", port: 9000 })).json();
  expect(apps.map((a: { name: string }) => a.name).sort()).toEqual(["dash", "notes"]);
  expect(r.store.job(job.id)).toMatchObject({ keep: true, name: "dash", port: 9000 });
  r.close();
});
