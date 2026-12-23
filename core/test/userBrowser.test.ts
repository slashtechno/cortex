// The user's own browser: connecting, the leave to use a site, and the user's choice of browser.
import { expect, test } from "bun:test";
import { LINK_VERSION, siteOf, type LinkFromCore, type LinkFromProgram, type ToolItem } from "@cortex/shared";
import { fakeBrowser } from "../src/adapters/fake/browser.ts";
import type { FakeReply } from "../src/adapters/fake/model.ts";
import { startRelay } from "../src/adapters/browser/relay.ts";
import type { UserBrowserRequest } from "@cortex/shared";
import { createLink } from "../src/link/index.ts";
import { rig, signIn, view } from "./helpers.ts";

const MAIL = "https://mail.example.com/inbox";
type Rig = ReturnType<typeof rig>;

/** A program on the other end of the link; `next` is the oldest message core sent it. */
function dial(link: Rig["link"]) {
  const inbox: LinkFromCore[] = [];
  const socket = link.accept({ send: (m) => inbox.push(JSON.parse(m)), close: () => {} }, () => true);
  return {
    say: (m: LinkFromProgram) => socket.receive(JSON.stringify(m)),
    hangUp: () => socket.closed(),
    async next() {
      while (!inbox.length) await Bun.sleep(1);
      return inbox.shift()!;
    },
  };
}
async function connect(r: Rig, who: { connection: string } | { name: string; label: string }) {
  const p = dial(r.link);
  p.say({ type: "hello", version: LINK_VERSION, boot: "b1", ...who });
  return { ...p, answer: await p.next() };
}

/** What the extension says: the sites its user allows. */
const state = (...sites: string[]): LinkFromProgram => ({ type: "event", body: { event: "sites", always: sites, now: [] } });

/** A rig with a browser that is online and allows no site, and a task in Auto. */
async function connected(replies: FakeReply[]) {
  const theirs = fakeBrowser({ [MAIL]: '- link "Next" [ref=e1]\n- button "Delete" [ref=e2]' });
  const r = rig(replies, { makeUserBrowser: () => theirs, browserGraceMs: 20, env: { CORTEX_URL: "http://cortex.example.com:8791" } });
  const program = await connect(r, { name: "laptop", label: "Chrome on macOS" });
  if (program.answer.type !== "ready") throw new Error(program.answer.type);
  const { connection } = program.answer;
  program.say(state());
  const task = r.store.createTask({ model: "fake", mode: "auto", browser: connection });
  const say = async (text: string) => {
    r.send(task.id, text);
    await r.runner.idle();
    return view(r.store, task.id).items.filter((i): i is ToolItem => i.kind === "tool");
  };
  return { r, theirs, program, task, say, connection };
}
const use = (args: object, tool = "user_browser"): FakeReply => ({ text: "", calls: [{ tool, args: args as Record<string, unknown> }] });
const done: FakeReply = { text: "Done." };

test("the link opens only with the user's session and from Cortex's own page, not another site's or another port's", async () => {
  const r = rig([]);
  const cookie = (await signIn(r)).cookie;
  const open = async (headers: Record<string, string>) =>
    (await r.api.request("http://localhost/api/link", { headers: { host: "localhost", upgrade: "websocket", ...headers } }, { server: { upgrade: () => true } })).status;
  expect(await open({ origin: "http://localhost" })).toBe(401);
  expect(await open({ origin: "http://evil.example.org", cookie })).toBe(403);
  expect(await open({ origin: "http://localhost:3000", cookie })).toBe(403);
  expect(await open({ origin: "http://localhost", cookie })).toBe(200);
  await r.close();
});

test("a browser is added once, even if it never heard its id, and one the user removed is refused when it comes back", async () => {
  const { r, program, connection } = await connected([]);
  program.hangUp();
  expect((await connect(r, { name: "laptop", label: "Chrome on macOS" })).answer).toEqual({ type: "ready", connection });
  expect((await connect(r, { connection })).answer).toEqual({ type: "ready", connection });
  r.connections.remove(connection);
  expect((await connect(r, { connection })).answer).toEqual({ type: "refused", why: "unknown" });
  expect(r.connections.list()).toEqual([]);
  await r.close();
});

test("signing out ends a connection that is already open", async () => {
  let signedIn = true;
  let closed = false;
  const link = createLink({ known: () => true, added: () => "c1", changed: () => {}, pingMs: 5 });
  const socket = link.accept({ send: (m) => m.includes("ping") && socket.receive('{"type":"pong"}'), close: () => (closed = true) }, () => signedIn);
  socket.receive(JSON.stringify({ type: "hello", version: LINK_VERSION, boot: "b1", connection: "c1" }));
  await Bun.sleep(30);
  expect(closed).toBe(false);
  signedIn = false;
  await Bun.sleep(30);
  expect([closed, link.online("c1")]).toEqual([true, false]);
});

test("a program's error reaches whoever asked, rather than the request waiting for its time limit", async () => {
  const { r, program, connection } = await connected([]);
  const asked = r.link.request(connection, { op: "tabs" });
  let m = await program.next();
  while (m.type !== "request" || (m.body as { op: string }).op !== "tabs") m = await program.next();
  program.say({ type: "reply", id: m.id, error: "No such tab." });
  await expect(asked).rejects.toThrow("No such tab.");
  await r.close();
});

/** Cortex, also as an app's address with a port and with the dot a name may end in. */
const OURS = ["http://localhost/settings", "https://localhost./", "https://cortex.example.com.:8791/", "https://p3000.cortex.example.com:8791/"];

test("a site asks first even in Auto, goes on once the browser allows it, and stops at the next step once removed there", async () => {
  const { r, theirs, program, task, say } = await connected([use({ action: "open", url: MAIL }), done, use({ action: "read" }), done, ...OURS.flatMap((url) => [use({ action: "open", url }), done])]);
  const [ask] = await say("Read my mail");
  expect(ask).toMatchObject({ state: "waiting", target: { browser: "laptop", site: "mail.example.com", grant: true } });
  let told = await program.next();
  while (told.type !== "request" || !(told.body as { sites?: string[] }).sites?.length) told = await program.next();
  expect(told.body).toEqual({ op: "asks", sites: ["mail.example.com"] });

  program.say(state("drive.example.com"));
  await Bun.sleep(5);
  expect(theirs.calls).toEqual([]);
  program.say(state("mail.example.com"));
  await Bun.sleep(5);
  await r.runner.idle();
  expect(theirs.lastPage(task.id)?.url).toBe(MAIL);

  program.say(state());
  expect((await say("Again")).at(-1)).toMatchObject({ state: "error", output: expect.stringContaining("no longer allowed") });
  // Cortex itself is refused outright: there the task could approve its own requests.
  for (const _ of OURS) expect((await say("Open settings")).at(-1)).toMatchObject({ state: "error" });
  await r.close();
});

test("a task goes on without a browser that is not there, but waits for one it already has a page in", async () => {
  const { r, theirs, program, task, say, connection } = await connected([
    use({ action: "tab" }),
    use({ action: "open", url: MAIL }),
    done,
    use({ action: "open", url: MAIL }),
    done,
    use({ action: "read" }),
    done,
  ]);
  program.hangUp();
  const away = await say("Read my mail");
  expect(away.map((i) => [i.state, i.output?.includes("laptop is offline")])).toEqual([
    ["error", true],
    ["error", true],
  ]);
  expect(theirs.calls).toEqual([]);

  const back = await connect(r, { connection });
  back.say(state("mail.example.com"));
  await say("Try again");
  expect(theirs.lastPage(task.id)?.url).toBe(MAIL);
  back.hangUp();
  r.send(task.id, "And now?");
  await Bun.sleep(100);
  expect(view(r.store, task.id).items.at(-1)).toMatchObject({ kind: "tool", state: "running" });
  (await connect(r, { connection })).say(state("mail.example.com"));
  await r.runner.idle();
  expect(view(r.store, task.id).items.findLast((i) => i.kind === "tool")).toMatchObject({ state: "ok" });
  await r.close();
});

test("a site is one exact host over https, and never an address Cortex may answer at", () => {
  expect(["https://Mail.example.com./x", "https://mail.example.com:8443/"].map(siteOf)).toEqual(["mail.example.com", "mail.example.com"]);
  for (const url of ["http://mail.example.com/", "https://127.1/", "https://[::1]/", "https://localhost/", "https://a.localhost./", "https://user@mail.example.com/", "chrome://settings"])
    expect(siteOf(url)).toBeNull();
});

test("a task not set to the user's browser cannot reach it, even on an allowed site, and its child and schedules follow its choice", async () => {
  const { r, theirs, program, task, say, connection } = await connected([done, use({ action: "open", url: MAIL }), done]);
  program.say(state("mail.example.com"));
  const child = r.tasks.spawnChild(r.store.task(task.id)!, { title: "Part", prompt: "Do a part" });
  await r.runner.idle();
  const w = r.schedules.create({ title: "Mail", instruction: "Read it", timing: { kind: "every", minutes: 60 } }, { createdBy: "agent", originTaskId: task.id });
  expect([r.store.task(child.id)?.browser, w.browser]).toEqual([connection, connection]);

  r.store.setTaskBrowser(task.id, null);
  expect((await say("Read my mail")).at(-1)).toMatchObject({ tool: "user_browser", state: "error" });
  expect(theirs.calls).toEqual([]);
  expect(r.store.task(child.id)?.browser).toBeNull();
  // A removed browser leaves its schedules isolated.
  r.store.deleteConnection(connection);
  expect(r.store.schedule(w.id)?.browser).toBeNull();
  await r.close();
});

test("a task is told that the user chose their own browser for it, also when they choose it midway", async () => {
  const { r, connection } = await connected([done, done]);
  const t = r.store.createTask({ model: "fake", mode: "auto" });
  const told = async () => {
    r.send(t.id, "Does our site have problems?");
    await r.runner.idle();
    return r.model.requests.at(-1)!.messages.filter((m) => m.text.includes("their own browser, laptop")).length;
  };
  expect(await told()).toBe(0);
  r.store.setTaskBrowser(t.id, connection);
  expect(await told()).toBe(1);
  await r.close();
});

test("a pointer path is not a round trip for each move, and the press still comes after all of it", async () => {
  const arrived: string[] = [];
  const relay = startRelay(async <T>(_task: string, r: UserBrowserRequest) => {
    const { type } = (r as unknown as { params: { type: string } }).params;
    if (type === "mouseMoved") await Bun.sleep(40);
    arrived.push(type);
    return {} as T;
  });
  const ws = new WebSocket(relay.endpoint("t1"));
  await new Promise((ok) => (ws.onopen = ok));
  const step = (id: number, type: string) =>
    new Promise((ok) => {
      ws.onmessage = ok;
      ws.send(JSON.stringify({ id, sessionId: "tab-1", method: "Input.dispatchMouseEvent", params: { type } }));
    });
  await step(1, "mouseMoved");
  await step(2, "mouseMoved");
  expect(arrived).toEqual([]);
  await step(3, "mousePressed");
  expect(arrived).toEqual(["mouseMoved", "mouseMoved", "mousePressed"]);
  ws.close();
});
