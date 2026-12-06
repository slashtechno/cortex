// Apps: kept jobs restart after the box does and stop when they expire; the gateway's forward_auth, and the sign-in through Cortex that makes a plain app address work in any browser.
import { expect, test } from "bun:test";
import { browser, rig, signIn } from "./helpers.ts";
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

type WithApp = Awaited<ReturnType<typeof withApp>>;

/** Cortex's answer to a signed-in browser an app host sent over: the exchange URL with its code. */
async function grant(a: WithApp, next = "/") {
  const res = await a.call("GET", `/apps/open?app=notes&next=${encodeURIComponent(next)}`);
  const url = new URL(res.headers.get("location")!);
  return { res, url, code: url.searchParams.get("code")! };
}

const exchange = (a: WithApp, code: string, host = "notes.localhost", next = "/") => a.gw(`/apps/exchange?code=${code}&next=${encodeURIComponent(next)}`, host);
const cookieOf = (res: Response) => res.headers.get("set-cookie")?.split(";")[0] ?? "";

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

test("a plain app address with no cookie goes through Cortex and lands signed in, on reload and in a second browser too", async () => {
  const a = await withApp();
  const first = browser(a.r);
  await first.signIn();
  const landed = await first.visit("http://notes.localhost/x?y=1");
  expect(landed).toMatchObject({ url: "http://notes.localhost/x?y=1", status: 200 });
  expect(landed.res!.headers.get("x-upstream")).toBe("box:8000");
  // App host, Cortex, the exchange on the app host, then the page with the code gone from the address.
  expect(landed.hops.map((h) => new URL(h.url).host + new URL(h.url).pathname)).toEqual(["notes.localhost/x", "localhost/api/apps/open", "notes.localhost/__cortex/auth"]);
  for (const h of landed.hops) {
    expect(h.res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(h.res.headers.get("cache-control")).toBe("no-store");
  }
  expect(landed.hops[2]!.res.headers.get("set-cookie")).toMatch(/^cortex_app=[\w-]+; Max-Age=\d+; Path=\/; HttpOnly; SameSite=Lax$/);
  // The app's cookie is on the app's host only, and Cortex's never is.
  expect(Object.keys(first.cookies("notes.localhost"))).toEqual(["cortex_app"]);
  expect(Object.keys(first.cookies("localhost"))).toEqual(["cortex_session"]);

  expect((await first.visit("http://notes.localhost/x?y=1")).hops).toHaveLength(0);

  const second = browser(a.r);
  await second.signIn();
  expect(await second.visit("http://notes.localhost/")).toMatchObject({ url: "http://notes.localhost/", status: 200 });
  a.r.close();
});

test("a signed-out browser is sent to Cortex's sign-in and then back to the app", async () => {
  const a = await withApp();
  const b = browser(a.r);
  const stopped = await b.visit("http://notes.localhost/x?y=1");
  const login = new URL(stopped.url);
  expect(login.origin + login.pathname).toBe("http://localhost/login");
  expect(b.cookies("notes.localhost")).toEqual({});
  // The sign-in page goes on to `next` once the browser is signed in.
  const next = login.searchParams.get("next")!;
  expect(next).toStartWith("/api/apps/open?");
  await b.signIn();
  expect(await b.visit(`http://localhost${next}`)).toMatchObject({ url: "http://notes.localhost/x?y=1", status: 200 });
  a.r.close();
});

test("a code works once, for a minute and only on its host; with a used one the plain address still signs in", async () => {
  let at = Date.parse("2026-12-05T10:00:00Z");
  const a = await withApp({ now: () => at });
  const g = await grant(a);
  expect(g.res.status).toBe(302);
  expect(g.url.origin + g.url.pathname).toBe("http://notes.localhost/__cortex/auth");
  const used = await exchange(a, g.code);
  const cookie = cookieOf(used);
  expect(cookie).toStartWith("cortex_app=");

  // Again: no cookie, only a redirect to the plain address.
  const again = await exchange(a, g.code);
  expect(again.status).toBe(302);
  expect(again.headers.get("location")).toBe("/");
  expect(again.headers.get("set-cookie")).toBeNull();
  // A browser signed in to nothing gets nowhere with it; one signed in to Cortex lands in the app through a new code.
  const stranger = browser(a.r);
  expect(new URL((await stranger.visit(g.url.href)).url).pathname).toBe("/login");
  expect(stranger.cookies("notes.localhost")).toEqual({});
  const owner = browser(a.r);
  await owner.signIn();
  expect(await owner.visit(g.url.href)).toMatchObject({ url: "http://notes.localhost/", status: 200 });

  expect(cookieOf(await exchange(a, (await grant(a)).code, "other.localhost"))).toBe("");
  const late = (await grant(a)).code;
  at += 61_000;
  expect(cookieOf(await exchange(a, late))).toBe("");

  // The app cookie lasts as long as a Cortex session.
  expect((await a.gw("/apps/auth", "notes.localhost", cookie)).status).toBe(200);
  at += a.r.settings.get().sessionDays * DAY;
  expect((await a.gw("/apps/auth", "notes.localhost", cookie)).status).toBe(302);
  a.r.close();
});

test("next is a path on the app at every step, never another host", async () => {
  const a = await withApp();
  for (const [next, to] of [
    ["/x?y=1", "/x?y=1"],
    ["//evil.example", "/"],
    ["https://evil.example/x", "/"],
    ["/\\evil.example", "/"],
    ["/\t/evil.example", "/"],
    ["/.//evil.example", "/"],
    ["javascript:alert(1)", "/"],
  ] as const) {
    // The app host's redirect to Cortex, Cortex's redirect back, and the exchange's redirect to the page.
    const out = await a.r.api.request("http://x/api/apps/auth", { headers: { host: "notes.localhost", "x-forwarded-uri": next } });
    expect(new URL(out.headers.get("location")!).searchParams.get("next")).toBe(to);
    const g = await grant(a, next);
    expect(g.url.host).toBe("notes.localhost");
    expect(g.url.searchParams.get("next")).toBe(to);
    expect((await exchange(a, g.code, "notes.localhost", next)).headers.get("location")).toBe(to);
    expect((await exchange(a, "used", "notes.localhost", next)).headers.get("location")).toBe(to);
  }
  a.r.close();
});

test("Cortex signs in only to an app that exists, and asks for a sign-in before saying which do", async () => {
  const a = await withApp();
  expect((await a.call("GET", "/apps/open?app=nothing&next=/")).status).toBe(404);
  const bad = await a.call("GET", `/apps/open?app=${encodeURIComponent("notes.evil.example/")}&next=/`);
  expect(bad.status).toBe(404);
  expect(bad.headers.get("location")).toBeNull();
  const out = await a.r.api.request("http://localhost/api/apps/open?app=nothing&next=/", { headers: { host: "localhost" } });
  expect(out.status).toBe(302);
  expect(out.headers.get("location")).toStartWith("/login?next=");
  a.r.close();
});

test("forward_auth: an unknown host is 401, a valid app cookie gives the upstream, Cortex's cookie alone signs in nowhere", async () => {
  const a = await withApp();
  expect((await a.gw("/apps/auth", "nothing.localhost")).status).toBe(401);
  const unknown = await a.gw("/apps/auth", "example.com");
  expect(unknown.status).toBe(401);
  expect(await unknown.text()).toContain("add <code>example.com</code> to <code>CORTEX_HOSTS</code>");
  // Cortex's session cookie on the app host does not count: the browser is sent to Cortex's own address like any other.
  const login = await a.r.api.request("http://localhost/api/auth/login", {
    method: "POST",
    headers: { host: "localhost", "content-type": "application/json" },
    body: JSON.stringify({ password: "pw" }),
  });
  const cortex = login.headers.get("set-cookie")!.split(";")[0]!;
  const sent = await a.gw("/apps/auth", "notes.localhost:8791", cortex);
  expect(sent.status).toBe(302);
  expect(sent.headers.get("location")).toBe("http://localhost:8791/api/apps/open?app=notes&next=%2F");
  // Only a page load is redirected.
  const post = await a.r.api.request("http://x/api/apps/auth", { headers: { host: "notes.localhost", "x-forwarded-method": "POST", "x-forwarded-uri": "/save" } });
  expect(post.status).toBe(401);
  expect(post.headers.get("location")).toBeNull();

  const cookie = cookieOf(await exchange(a, (await grant(a)).code));
  const ok = await a.gw("/apps/auth", "notes.localhost", `${cortex}; ${cookie}; theme=dark`);
  expect(ok.status).toBe(200);
  expect(ok.headers.get("x-upstream")).toBe("box:8000");
  expect(ok.headers.get("x-app-cookie")).toBe("theme=dark");
  // The cookie belongs to one app's host.
  expect((await a.gw("/apps/auth", "other.localhost", cookie)).status).toBe(401);
  expect((await a.gw("/apps/auth", "notes.192-0-2-10.sslip.io", cookie)).status).toBe(302);

  await a.r.jobs.stop(a.job.id, "user");
  const stopped = await a.gw("/apps/auth", "notes.localhost", cookie);
  expect(stopped.status).toBe(503);
  expect(await stopped.text()).toContain(`<a href="http://localhost/activity#${a.job.id}">`);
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
