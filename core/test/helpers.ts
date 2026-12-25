// A core wired to the fake model and the fake box, on a temp data folder.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ensurePassword } from "../src/auth/index.ts";
import { replay, type TaskView } from "@cortex/shared";
import { createStore, type Store } from "../src/store/index.ts";
import { createApi } from "../src/http/index.ts";
import { wireCore } from "../src/wire.ts";
import type { MakeUserBrowser } from "../src/userBrowser/index.ts";
import { openVault } from "../src/vault/index.ts";
import { readAccessEnv } from "../src/access/env.ts";
import type { Box } from "../src/ports/box.ts";
import { fakeModel, type FakeReply } from "../src/adapters/fake/model.ts";
import { fakeBox, type FakeBox, type FakeExec } from "../src/adapters/fake/box.ts";
import { fakeReviewer, fakeWeb } from "../src/adapters/fake/web.ts";
import { fakeNotifier } from "../src/adapters/fake/notify.ts";
import { skillsDir } from "../src/adapters/skillsDir/index.ts";
import type { SkillFiles } from "../src/ports/skills.ts";
import { fakeTailnet } from "../src/adapters/fake/tailnet.ts";
import type { ChatMessage, ObjectRequest } from "../src/ports/model.ts";
import type { Notifier } from "../src/ports/notifier.ts";
import type { Connections } from "../src/ports/connections.ts";
import type { Web } from "../src/ports/web.ts";
import type { Browser } from "../src/ports/browser.ts";
import { fakeBrowser, type FakeBrowser } from "../src/adapters/fake/browser.ts";

export const noConnections: Connections = {
  listTools: async () => [],
  call: async () => ({ ok: false, output: "no connections in this test" }),
  authorize: async () => null,
  finishAuthorize: async () => {},
};

export const tempDir = () => mkdtempSync(join(tmpdir(), "cortex-test-"));
export const cleanup = (dir: string) => rmSync(dir, { recursive: true, force: true });

type RigOptions<B> = {
  /** The data folder of a core that stopped, to start again on; closing this one deletes it. */
  dir?: string;
  exec?: FakeExec;
  box?: B;
  promoteAfterMs?: number;
  browserGraceMs?: number;
  sleep?: (ms: number) => Promise<void>;
  reviewer?: ReturnType<typeof fakeReviewer>;
  connections?: Connections;
  web?: Web;
  browser?: Browser;
  /** The user's own browser, once one is paired. */
  makeUserBrowser?: MakeUserBrowser;
  now?: () => number;
  /** No provider or model choices, as on a first run. */
  bare?: boolean;
  /** Answers the model's structured calls (the noticing pass). */
  object?: (r: ObjectRequest) => unknown;
  notifier?: Notifier;
  /** The check of an added connection's address; tests allow everything by default. */
  guard?: (u: string) => Promise<URL>;
  skills?: SkillFiles;
  ollamaCandidates?: string[];
  tailnet?: ReturnType<typeof fakeTailnet>;
  version?: string;
  hosts?: string[];
  /** CORTEX_URL, CORTEX_APPS_URL and the sign-in proxy, as main reads them. */
  env?: { CORTEX_URL?: string; CORTEX_APPS_URL?: string; CORTEX_SIGN_IN_PROXY?: string; CORTEX_PROXY_USER?: string };
};

/** The latest runs, newest first. */
export const recentRuns = (store: Store) => store.db.query<{ taskId: string; trigger: string }, []>("SELECT task_id AS taskId, trigger FROM runs ORDER BY created_at DESC").all();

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
  const reach = readAccessEnv(o.env ?? {});
  const core = wireCore({
    sites: reach.sites,
    store,
    box,
    makeModel: () => model,
    makeReviewer: () => reviewer,
    connections: o.connections ?? noConnections,
    web,
    browser,
    makeUserBrowser: o.makeUserBrowser ?? (() => fakeBrowser()),
    notifier,
    skills,
    guard: o.guard ?? (async (u) => new URL(u)),
    vault: openVault(store, "test vault password", 1000),
    bootId: Bun.randomUUIDv7(),
    onDelta: () => {},
    tailnet,
    dataDir: dir,
    skillsDir: join(dir, "skills"),
    version: o.version ?? "0.6.0",
    ...(o.now ? { now: o.now } : {}),
    ...(o.sleep ? { sleep: o.sleep } : {}),
    ollamaCandidates: o.ollamaCandidates ?? [],
    ...(o.promoteAfterMs ? { promoteAfterMs: o.promoteAfterMs } : {}),
    ...(o.browserGraceMs ? { browserGraceMs: o.browserGraceMs } : {}),
  });
  if (!o.bare && !store.providers().length) {
    const p = core.models.add({ kind: "ollama", name: "Fake", url: "http://fake.test", options: { numCtx: 32_768 } });
    core.models.setChoice("default", { providerId: p.id, model: "fake" });
    core.models.setChoice("reviewer", { providerId: p.id, model: "fake-reviewer" });
  }
  const api = createApi({
    hosts: new Set([...(o.hosts ?? ["localhost"]), ...reach.sites.map((x) => x.url.hostname)]),
    sites: reach.sites.map((x) => x.url),
    proxyUser: reach.proxyUser,
    store,
    ...core,
    box,
    deltas: new Map(),
    onDelta: new Set(),
    passwordFile: join(dir, "initial-password"),
    sleep: o.sleep ?? (async () => {}),
  });
  runners.set(store, core.runner);
  const send = (taskId: string, text: string) => core.tasks.submit(taskId, { text, requestId: crypto.randomUUID() });
  // A loop a test left running (a run its last step queued) ends before the store closes, or it throws into whichever test runs next.
  const close = async () => {
    for (const end = Date.now() + DRAIN_MS; !core.runner.quiet() && Date.now() < end; ) await Promise.race([core.runner.idle(), Bun.sleep(DRAIN_MS)]);
    core.link.stop();
    store.close();
    cleanup(dir);
  };
  return { dir, store, model, box, web, browser, reviewer, notifier, tailnet, skillFiles: skills, ...core, reach, api, send, close, [Symbol.asyncDispose]: close };
}

export const view = (store: Store, taskId: string) => replay(store.events(taskId));

/** Starts a run nobody watches, as a schedule does. */
export function unattended(r: ReturnType<typeof rig>, taskId: string, text: string) {
  const run = r.store.tx(() => {
    r.store.append(taskId, "message.user", { text, requestId: crypto.randomUUID() });
    return r.store.queueRun(taskId, "schedule", false);
  });
  r.runner.start(run);
}

/** Signs in to a rig's API; the result sends JSON with the session `cookie`. */
export async function signIn(r: { store: Store; dir: string; api: { request: (url: string, init?: RequestInit) => Response | Promise<Response> } }) {
  await ensurePassword(r.store, join(r.dir, "pw"), "pw");
  const res = await r.api.request("http://localhost/api/auth/login", { method: "POST", headers: { host: "localhost", "content-type": "application/json" }, body: JSON.stringify({ password: "pw" }) });
  const H = { host: "localhost", "content-type": "application/json", cookie: res.headers.get("set-cookie")!.split(";")[0]! };
  // A string body is sent as it is (an upload); an object as JSON.
  const call = (method: string, path: string, body?: object | string) =>
    r.api.request(`http://localhost/api${path}`, { method, headers: H, ...(body ? { body: typeof body === "string" ? body : JSON.stringify(body) } : {}) });
  return Object.assign(call, { cookie: H.cookie });
}

export async function until(store: Store, taskId: string, ok: (v: TaskView) => boolean, what = "the expected state"): Promise<TaskView> {
  for (let i = 0; i < 400; i++) {
    const v = view(store, taskId);
    if (ok(v)) return v;
    await Bun.sleep(5);
  }
  throw new Error(`Timed out waiting for ${what}: ${JSON.stringify(view(store, taskId).items.map((i) => i.kind + ("state" in i ? `:${i.state}` : "")))}`);
}

/** A request's messages without the clock line that ends the last one: the history a test reads. */
export const sent = (r: { messages: ChatMessage[] }) => r.messages.map((m) => ("text" in m ? { ...m, text: m.text.replace(/\n\n\[clock\] [^\n]*$/, "") } : m));

/** A request's last message before its clock line. */
export const lastSent = (r: { messages: ChatMessage[] }) => sent(r).at(-1)!;

/** A request's messages without the clock line and without the UTC stamp on each: the content a test reads. */
export const texts = (r: { messages: ChatMessage[] }) => sent(r).map((m) => m.text.replace(/^\[[^\]]*\]\n/, ""));

/** A request's user messages, without the stamp on each. */
export const users = (r: { messages: ChatMessage[] }) => sent(r).flatMap((m) => (m.role === "user" ? [m.text.replace(/^\[[^\]]*\]\n/, "")] : []));

/** Waits until the model has been asked `n` times: the loop has reached that step, however busy the machine is. */
export async function asked(model: { requests: unknown[] }, n: number): Promise<void> {
  for (let i = 0; i < 400 && model.requests.length < n; i++) await Bun.sleep(5);
  if (model.requests.length < n) throw new Error(`Timed out waiting for model request ${n}; saw ${model.requests.length}.`);
}

/** How long closing a rig waits for loops still running; past it the store closes anyway. */
const DRAIN_MS = 2_000;

// Each rig's runner by its store, so `settled` also waits for the loop's own last step.
const runners = new WeakMap<Store, { busy: (taskId: string) => boolean }>();
export const settled = (store: Store, taskId: string) => until(store, taskId, (v) => !store.liveRun(taskId) && v.status !== "running" && !runners.get(store)?.busy(taskId), "the run to end");
export const waiting = (store: Store, taskId: string) => until(store, taskId, (v) => v.status === "waiting", "an approval");

export const pendingAction = (v: TaskView) => {
  const t = v.items.find((i) => i.kind === "tool" && i.state === "waiting");
  if (t?.kind !== "tool" || !t.actionId) throw new Error("no pending action");
  return t.actionId;
};
