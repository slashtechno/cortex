// The user's own browser: connecting, the leave to use a site, and the user's choice of browser.
import { expect, test } from "bun:test";
import { LINK_VERSION, type LinkFromCore, type LinkFromProgram, type ToolItem } from "@cortex/shared";
import { fakeBrowser } from "../src/adapters/fake/browser.ts";
import type { FakeReply } from "../src/adapters/fake/model.ts";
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

/** A rig with a browser that is online, and a task in Auto. */
async function connected(replies: FakeReply[]) {
  const theirs = fakeBrowser({ [MAIL]: '- link "Next" [ref=e1]\n- button "Delete" [ref=e2]' });
  const r = rig(replies, { makeUserBrowser: () => theirs, env: { CORTEX_URL: "http://cortex.example.com:8791" } });
  const program = await connect(r, { name: "laptop", label: "Chrome on macOS" });
  if (program.answer.type !== "ready") throw new Error(program.answer.type);
  const { connection } = program.answer;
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

test("a browser the user removed is refused when it comes back, rather than added again", async () => {
  const { r, program, connection } = await connected([]);
  program.hangUp();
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
  const m = await program.next();
  program.say({ type: "reply", id: m.type === "request" ? m.id : -1, error: "No such tab." });
  await expect(asked).rejects.toThrow("No such tab.");
  await r.close();
});

/** Cortex, also as an app's address with a port and with the dot a name may end in. */
const OURS = ["http://localhost/settings", "http://localhost./", "http://cortex.example.com.:8791/", "http://p3000.cortex.example.com:8791/"];

test("a site asks first even in Auto, runs once allowed, and stops at the next step once removed", async () => {
  const { r, theirs, task, say, connection } = await connected([
    use({ action: "open", url: MAIL }),
    done,
    use({ action: "read" }),
    done,
    ...OURS.flatMap((url) => [use({ action: "open", url }), done]),
  ]);
  const [ask] = await say("Read my mail");
  expect(ask).toMatchObject({ state: "waiting", target: { browser: "laptop", site: "mail.example.com", grant: true } });
  expect(theirs.calls).toEqual([]);

  r.runner.decide(ask!.actionId!, "approve");
  await r.runner.idle();
  expect(r.connections.get(connection).grants).toMatchObject([{ scope: "mail.example.com", task: { id: task.id } }]);
  expect(theirs.lastPage(task.id)?.url).toBe(MAIL);

  r.grants.remove(connection, r.connections.get(connection).grants[0]!.id);
  expect((await say("Again")).at(-1)).toMatchObject({ state: "error", output: expect.stringContaining("no longer allowed") });
  // Cortex itself is refused outright: there the task could approve its own requests.
  for (const _ of OURS) expect((await say("Open settings")).at(-1)).toMatchObject({ state: "error" });
  await r.close();
});

test("a task not set to the user's browser cannot reach it, even on an always allowed site, and its child and schedules follow its choice", async () => {
  const { r, theirs, task, say, connection } = await connected([done, use({ action: "open", url: MAIL }), done]);
  r.grants.give(connection, "mail.example.com", "always", null);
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
