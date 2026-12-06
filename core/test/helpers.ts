// A core wired to the fake model and the fake box, on a temp data folder.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ensurePassword } from "../src/auth/index.ts";
import { replay, type TaskView } from "@cortex/shared";
import { createStore, type Store } from "../src/store/index.ts";
import { createApi } from "../src/http/index.ts";
import { wireCore } from "../src/wire.ts";
import type { Box } from "../src/ports/box.ts";
import { fakeModel, type FakeReply } from "../src/adapters/fake/model.ts";
import { fakeBox, type FakeBox, type FakeExec } from "../src/adapters/fake/box.ts";
import { fakeReviewer, fakeWeb } from "../src/adapters/fake/web.ts";
import { fakeNotifier } from "../src/adapters/fake/notify.ts";
import { skillsDir } from "../src/adapters/skillsDir/index.ts";
import type { SkillFiles } from "../src/ports/skills.ts";
import { fakeTailnet } from "../src/adapters/fake/tailnet.ts";
import type { ObjectRequest } from "../src/ports/model.ts";
import type { Notifier } from "../src/ports/notifier.ts";
import type { Connections } from "../src/ports/connections.ts";
import type { Web } from "../src/ports/web.ts";
import type { Browser } from "../src/ports/browser.ts";
import { fakeBrowser, type FakeBrowser } from "../src/adapters/fake/browser.ts";

const noConnections: Connections = {
  listTools: async () => [],
  call: async () => ({ ok: false, output: "no connections in this test" }),
  authorize: async () => null,
  finishAuthorize: async () => {},
};

export const tempDir = () => mkdtempSync(join(tmpdir(), "cortex-test-"));
export const cleanup = (dir: string) => rmSync(dir, { recursive: true, force: true });

type RigOptions<B> = {
  dir?: string;
  exec?: FakeExec;
  box?: B;
  promoteAfterMs?: number;
  sleep?: (ms: number) => Promise<void>;
  reviewer?: ReturnType<typeof fakeReviewer>;
  connections?: Connections;
  web?: Web;
  browser?: Browser;
  now?: () => number;
  /** No provider or model choices, as on a first run. */
  bare?: boolean;
  /** Answers the model's structured calls (the noticing pass). */
  object?: (r: ObjectRequest) => unknown;
  notifier?: Notifier;
  /** The address guard; tests allow everything by default. */
  guard?: (u: string) => Promise<URL>;
  skills?: SkillFiles;
  ollamaCandidates?: string[];
  tailnet?: ReturnType<typeof fakeTailnet>;
  version?: string;
  repo?: string | null;
  fetch?: typeof fetch;
  hosts?: string[];
};

/** `box` reuses a fake box across a restart (it outlives core), or plugs in a real one. Every task runs on one fake provider, the default. */
export function rig<B extends Box = FakeBox>(replies: FakeReply[] | Parameters<typeof fakeModel>[0], o: RigOptions<B> = {}) {
  const dir = o.dir ?? tempDir();
  const store = createStore(join(dir, "cortex.db"), o.now);
  const model = fakeModel(replies, o.object);
  const notifier = (o.notifier ?? fakeNotifier()) as ReturnType<typeof fakeNotifier>;
  const skills = o.skills ?? skillsDir(join(dir, "skills"));
  const box = (o.box ?? fakeBox(o.exec)) as B;
  const reviewer = o.reviewer ?? fakeReviewer();
  const tailnet = o.tailnet ?? fakeTailnet();
  const web = o.web ?? fakeWeb();
  const browser = (o.browser ?? fakeBrowser()) as FakeBrowser;
  const core = wireCore({
    store,
    box,
    makeModel: () => model,
    makeReviewer: () => reviewer,
    connections: o.connections ?? noConnections,
    web,
    browser,
    notifier,
    skills,
    guard: o.guard ?? (async (u) => new URL(u)),
    vaultPassword: "test vault password",
    vaultIterations: 1000,
    bootId: Bun.randomUUIDv7(),
    onDelta: () => {},
    tailnet,
    dataDir: dir,
    skillsDir: join(dir, "skills"),
    version: o.version ?? "0.6.0",
    repo: o.repo ?? null,
    upstreamHost: "box",
    cortexHosts: o.hosts ?? ["localhost"],
    ...(o.fetch ? { fetch: o.fetch } : {}),
    ...(o.now ? { now: o.now } : {}),
    ...(o.sleep ? { sleep: o.sleep } : {}),
    ...(o.ollamaCandidates ? { ollamaCandidates: o.ollamaCandidates } : {}),
    ...(o.promoteAfterMs ? { promoteAfterMs: o.promoteAfterMs } : {}),
  });
  if (!o.bare && !store.providers().length) {
    const p = core.models.add({ kind: "ollama", name: "Fake", url: "http://fake.test" });
    core.models.setChoice("default", { providerId: p.id, model: "fake" });
    core.models.setChoice("reviewer", { providerId: p.id, model: "fake-reviewer" });
  }
  const api = createApi({
    hosts: new Set(o.hosts ?? ["localhost"]),
    store,
    ...core,
    box,
    deltas: new Map(),
    onDelta: new Set(),
    passwordFile: join(dir, "initial-password"),
    sleep: o.sleep ?? (async () => {}),
  });
  const send = (taskId: string, text: string) => core.tasks.submit(taskId, { text, requestId: crypto.randomUUID() });
  return { dir, store, model, box, web, browser, reviewer, notifier, tailnet, skillFiles: skills, ...core, api, send, close: () => (store.close(), o.dir ? undefined : cleanup(dir)) };
}

export const view = (store: Store, taskId: string) => replay(store.events(taskId));

/** Signs in to a rig's API; `call` sends JSON with the session cookie. */
export async function signIn(r: { store: Store; dir: string; api: { request: (url: string, init?: RequestInit) => Response | Promise<Response> } }) {
  await ensurePassword(r.store, join(r.dir, "pw"), "pw");
  const res = await r.api.request("http://localhost/api/auth/login", { method: "POST", headers: { host: "localhost", "content-type": "application/json" }, body: JSON.stringify({ password: "pw" }) });
  const H = { host: "localhost", "content-type": "application/json", cookie: res.headers.get("set-cookie")!.split(";")[0]! };
  // A string body is sent as it is (an upload); an object as JSON.
  return (method: string, path: string, body?: object | string) =>
    r.api.request(`http://localhost/api${path}`, { method, headers: H, ...(body ? { body: typeof body === "string" ? body : JSON.stringify(body) } : {}) });
}

export async function until(store: Store, taskId: string, ok: (v: TaskView) => boolean, what = "the expected state"): Promise<TaskView> {
  for (let i = 0; i < 400; i++) {
    const v = view(store, taskId);
    if (ok(v)) return v;
    await Bun.sleep(5);
  }
  throw new Error(`Timed out waiting for ${what}: ${JSON.stringify(view(store, taskId).items.map((i) => i.kind + ("state" in i ? `:${i.state}` : "")))}`);
}

export const settled = (store: Store, taskId: string) => until(store, taskId, (v) => !store.liveRun(taskId) && v.status !== "running", "the run to end");
export const waiting = (store: Store, taskId: string) => until(store, taskId, (v) => v.status === "waiting", "an approval");

export const pendingAction = (v: TaskView) => {
  const t = v.items.find((i) => i.kind === "tool" && i.state === "waiting");
  if (t?.kind !== "tool" || !t.actionId) throw new Error("no pending action");
  return t.actionId;
};

type Api = { request: (url: string, init?: RequestInit) => Response | Promise<Response> };
export type Hop = { url: string; res: Response };

/**
 * A browser with its own cookies, routed the way the gateway routes: on Cortex's host `/api/*` reaches core and any other path is the
 * web app; on any other host `/__cortex/*` is the code exchange and the rest goes through forward_auth. `visit` follows redirects
 * and returns where it ended: a 200 from forward_auth means the app answered.
 */
export function browser(r: { store: Store; dir: string; api: Api }, cortex = "http://localhost") {
  const jar = new Map<string, Map<string, string>>();
  const send = async (url: URL, path: string, init: RequestInit = {}) => {
    const cookie = [...(jar.get(url.hostname) ?? [])].map(([k, v]) => `${k}=${v}`).join("; ");
    const res = await r.api.request(`${url.origin}${path}`, { ...init, headers: { host: url.host, ...(cookie ? { cookie } : {}), ...init.headers } });
    for (const c of res.headers.getSetCookie()) {
      const [name, value] = c.split(";")[0]!.split("=") as [string, string];
      if (!jar.has(url.hostname)) jar.set(url.hostname, new Map());
      jar.get(url.hostname)!.set(name, value);
    }
    return res;
  };
  return {
    cookies: (host: string) => Object.fromEntries(jar.get(host) ?? []),
    async signIn() {
      await ensurePassword(r.store, join(r.dir, "pw"), "pw");
      return send(new URL(cortex), "/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "pw" }) });
    },
    async visit(start: string): Promise<{ url: string; status: number; res: Response | null; hops: Hop[] }> {
      const hops: Hop[] = [];
      for (let url = new URL(start); hops.length < 10; ) {
        const path = url.pathname + url.search;
        if (url.origin === cortex && !url.pathname.startsWith("/api/")) return { url: url.href, status: 200, res: null, hops };
        const res =
          url.origin === cortex
            ? await send(url, path)
            : url.pathname.startsWith("/__cortex/")
              ? await send(url, `/api/apps/exchange${url.search}`)
              : await send(url, "/api/apps/auth", { headers: { "x-forwarded-method": "GET", "x-forwarded-uri": path } });
        if (res.status !== 302) return { url: url.href, status: res.status, res, hops };
        hops.push({ url: url.href, res });
        url = new URL(res.headers.get("location")!, url);
      }
      throw new Error(`Too many redirects from ${start}: ${hops.map((h) => h.url).join(" -> ")}`);
    },
  };
}
