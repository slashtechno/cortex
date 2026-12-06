// Apps: kept jobs restart after the box does and stop when they expire; a port in the box opens at its own hostname, which the gateway routes and core never answers.
import { expect, test } from "bun:test";
import { join } from "node:path";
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

test("an app stops when its time runs out, notes it without a run, and Start gives it a fresh week", async () => {
  let at = Date.parse("2026-12-05T10:00:00Z");
  const { r, call, job, t } = await withApp({ now: () => at });
  expect(r.store.job(job.id)!.expiresAt).toBe(at + 7 * DAY);
  at += 7 * DAY + 1;
  expect(await r.jobs.expire()).toBe(1);
  expect(r.store.job(job.id)).toMatchObject({ state: "stopped", stopReason: "expired", keep: true });
  expect(r.store.liveRun(t.id)).toBeNull();
  const apps = await (await call("GET", "/apps")).json();
  expect(apps).toMatchObject([{ name: "notes", state: "expired", url: "http://p8000.localhost" }]);
  const started = await (await call("POST", `/apps/${job.id}/start`)).json();
  expect(started[0]).toMatchObject({ state: "running", expiresAt: at + 7 * DAY });
  r.close();
});

test("names and ports are checked: a short label, unique, never the box's own port", async () => {
  const { r, t } = await withApp();
  const { job: other } = await r.jobs.start(t, { id: "j_app00002", command: "bun serve.ts", cwd: "." });
  expect(r.jobs.checkApp({ name: "notes", port: 9000 })).toContain("already named notes");
  expect(r.jobs.checkApp({ name: "Not_ok", port: 9000 })).toContain("lowercase");
  expect(r.jobs.checkApp({ name: "other", port: 8793 })).toContain("cannot be an app's port");
  expect(r.jobs.checkApp({ name: "other", port: 8000 })).toContain("already uses port 8000");
  expect(r.jobs.keep(other.id, { name: "other", port: 9000 }).name).toBe("other");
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

test("a port's name under another domain is served only under the owner's pattern, so a foreign name pointed at Cortex reads nothing", async () => {
  const { r } = await withApp();
  const asked = async (host: string) => (await r.api.request("http://x/api/apps/host", { headers: { host } })).status;
  expect(await asked("p5173.evil.example")).toBe(404);
  expect(await asked("p5173.apps.example.com")).toBe(404);
  r.access.setPattern("https://{app}.apps.example.com");
  expect(await asked("p5173.apps.example.com")).toBe(204);
  expect(await asked("p5173.apps.example.com:8443")).toBe(204);
  for (const host of ["p5173.evil.example", "p5173.apps.example.com.evil.example", "p5173.evilapps.example.com", "notes.apps.example.com", "p5173.x.apps.example.com", "apps.example.com", "localhost"])
    expect(await asked(host)).toBe(404);
  // The name still gets nothing else from core.
  expect((await r.api.request("http://x/api/auth", { headers: { host: "p5173.apps.example.com" } })).status).toBe(421);
  r.close();
});

test("the gateway takes Cortex's session cookie off a request to the box and leaves the app's own", async () => {
  const caddyfile = await Bun.file(join(import.meta.dir, "../../web/Caddyfile")).text();
  const finds = [...caddyfile.matchAll(/request_header Cookie `([^`]+)` ""/g)].map((m) => new RegExp(m[1]!, "g"));
  expect(finds).toHaveLength(2);
  const strip = (cookie: string) => finds.reduce((c, find) => c.replace(find, ""), cookie);
  expect(strip("cortex_session=abc")).toBe("");
  expect(strip("__Host-cortex_session=abc")).toBe("");
  expect(strip("theme=dark; cortex_session=abc; sid=1")).toBe("theme=dark; sid=1");
  expect(strip("__Host-cortex_session=abc; theme=dark")).toBe("theme=dark");
  expect(strip("theme=dark; __Host-cortex_session=abc; cortex_session=def")).toBe("theme=dark");
  expect(strip("cortex_session=abc; __Host-cortex_session=def; theme=dark")).toBe("theme=dark");
  expect(strip("theme=dark; my_cortex_session_note=1")).toBe("theme=dark; my_cortex_session_note=1");
  // The same names core sets.
  const { SESSION_COOKIE, SECURE_SESSION_COOKIE } = await import("../src/http/auth.ts");
  expect([SESSION_COOKIE, SECURE_SESSION_COOKIE]).toEqual(["cortex_session", "__Host-cortex_session"]);
  // Without asking core, only a port's name under localhost or the IP DNS domain is proxied: the gateway's two matchers, as it applies them.
  const local = new RegExp(caddyfile.match(/@local header_regexp port Host (\S+)/)![1]!);
  const ipLabel = new RegExp(caddyfile.match(/@ipdns \{\s+header_regexp port Host (\S+)/)![1]!);
  // The domain is compared as text: in the pattern its dots would match any character.
  expect(caddyfile).toContain('expression `{http.request.host}.endsWith(".{$CORTEX_IP_DNS:sslip.io}")`\n\t}\n\thandle @ipdns');
  const port = (host: string, ipDns = "sslip.io") => host.match(local)?.[1] ?? (host.replace(/:\d+$/, "").endsWith(`.${ipDns}`) ? host.match(ipLabel)?.[1] : undefined);
  for (const host of ["p5173.localhost:8791", "p5173.127-0-0-1.sslip.io:8791", "p5173.100-64-1-2.sslip.io:8791", "p5173.2001-db8--1.sslip.io"]) expect(port(host)).toBe("5173");
  for (const host of [
    "p5173.evil.example",
    "p5173.evil.example:8791",
    "p5173.localhost.evil.example",
    "p5173.127-0-0-1.sslip.io.evil.example",
    "p5173.127-0-0-1.sslipxio",
    "p5173.127-0-0-1.nip.io",
    "notes.localhost",
    "notes.127-0-0-1.sslip.io",
    "p05173.localhost",
    "p.localhost",
    "xp5173.localhost",
    "p5173",
  ])
    expect(port(host)).toBeUndefined();
  expect(port("p5173.127-0-0-1.nip.io:8791", "nip.io")).toBe("5173");
  expect(port("p5173.127-0-0-1.sslip.io:8791", "nip.io")).toBeUndefined();
  expect(new RegExp(caddyfile.match(/@daemon header_regexp Host (\S+)/)![1]!).test("p8793.localhost:8791")).toBe(true);
  expect(caddyfile.indexOf("handle @daemon")).toBeLessThan(caddyfile.indexOf("reverse_proxy box:"));
});

test("CORTEX_IP_DNS changes the names ports get and the names Cortex is never served under", async () => {
  const r = rig([], { ipDns: "nip.io", hosts: ["localhost", "cortex.192-0-2-10.nip.io", "cortex.192-0-2-10.sslip.io"] });
  const call = await signIn(r);
  const t = r.store.createTask({ model: "fake" });
  const { job } = await r.jobs.start(t, { id: "j_app00005", command: "bun serve.ts", cwd: "." });
  r.jobs.keep(job.id, { name: "notes", port: 8000 });
  r.box.listening = [{ port: 5173, address: "0.0.0.0", pid: 11, owner: { projectId: t.projectId, taskId: t.id } }];
  const at = { url: "http://192.0.2.10:8791", proto: "http", host: "192.0.2.10", port: "8791", kind: "ip" } as const;
  expect((await r.apps.list(at))[0]!.url).toBe("http://p8000.192-0-2-10.nip.io:8791");
  expect(r.apps.urlFor(at, 5173)).toBe("http://p5173.192-0-2-10.nip.io:8791");
  expect((await r.access.state(at)).portUrl).toBe("http://p<port>.192-0-2-10.nip.io:8791");
  const status = async (host: string) => (await r.api.request("http://x/api/auth", { headers: { host } })).status;
  expect(await status("cortex.192-0-2-10.nip.io")).toBe(421);
  expect(await status("p8000.192-0-2-10.nip.io:8791")).toBe(421);
  // sslip.io is an ordinary domain now.
  expect(await status("cortex.192-0-2-10.sslip.io")).toBe(200);
  expect((await call("GET", "/apps")).status).toBe(200);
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

test("Keep as app marks a running job, refuses a taken name, and 404s an unknown job", async () => {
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
