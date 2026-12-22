// The user's own browser: pairing, the leave to use a site, and the user's choice of browser.
import { expect, test } from "bun:test";
import { LINK_VERSION, linkProof, type LinkFromCore, type LinkFromProgram, type ToolItem } from "@cortex/shared";
import { fakeBrowser } from "../src/adapters/fake/browser.ts";
import type { FakeReply } from "../src/adapters/fake/model.ts";
import { rig, view } from "./helpers.ts";

const MAIL = "https://mail.example.com/inbox";
type Rig = ReturnType<typeof rig>;

/** A program on the other end of the link; `next` is the oldest message core sent it. */
function dial(link: Rig["link"]) {
  const inbox: LinkFromCore[] = [];
  const socket = link.accept({ send: (m) => inbox.push(JSON.parse(m)), close: () => {} });
  return {
    say: (m: LinkFromProgram) => socket.receive(JSON.stringify(m)),
    hangUp: () => socket.closed(),
    async next() {
      while (!inbox.length) await Bun.sleep(1);
      return inbox.shift()!;
    },
  };
}
async function pair(r: Rig, code: string) {
  const p = dial(r.link);
  p.say({ type: "pair", version: LINK_VERSION, code, label: "Chrome on macOS" });
  return p.next();
}
async function online(r: Rig, connection: string, key: string) {
  const p = dial(r.link);
  p.say({ type: "hello", version: LINK_VERSION, connection, nonce: "program", boot: "b1" });
  const c = await p.next();
  if (c.type !== "challenge") return { ...p, answer: c };
  p.say({ type: "proof", proof: await linkProof(key, "program", { connection, core: c.nonce, program: "program" }) });
  return { ...p, answer: await p.next() };
}

/** A rig with a paired browser that is online, and a task in Auto. */
async function paired(replies: FakeReply[]) {
  const theirs = fakeBrowser({ [MAIL]: '- link "Next" [ref=e1]\n- button "Delete" [ref=e2]' });
  const r = rig(replies, { makeUserBrowser: () => theirs, env: { CORTEX_URL: "http://cortex.example.com:8791" } });
  const answer = await pair(r, r.link.startPairing("laptop").code);
  if (answer.type !== "paired") throw new Error(answer.type);
  const program = await online(r, answer.connection, answer.key);
  const task = r.store.createTask({ model: "fake", mode: "auto", browser: answer.connection });
  const say = async (text: string) => {
    r.send(task.id, text);
    await r.runner.idle();
    return view(r.store, task.id).items.filter((i): i is ToolItem => i.kind === "tool");
  };
  return { r, theirs, program, task, say, connection: answer.connection, key: answer.key };
}
const use = (args: object, tool = "user_browser"): FakeReply => ({ text: "", calls: [{ tool, args: args as Record<string, unknown> }] });
const done: FakeReply = { text: "Done." };

test("a pairing code works once and not after it expires, and a wrong key gets no connection", async () => {
  let now = 1_000_000;
  const r = rig([], { now: () => now });
  const { code } = r.link.startPairing("laptop");
  const first = await pair(r, code);
  expect(first).toMatchObject({ type: "paired" });
  expect(await pair(r, code)).toEqual({ type: "refused", why: "expired" });
  const late = r.link.startPairing("desktop");
  now = late.expiresAt;
  expect(await pair(r, late.code)).toEqual({ type: "refused", why: "expired" });
  const id = first.type === "paired" ? first.connection : "";
  expect((await online(r, id, "a guess")).answer).toEqual({ type: "refused", why: "refused" });
  expect(r.link.online(id)).toBe(false);
  await r.close();
});

test("a program's error reaches whoever asked, rather than the request waiting for its time limit", async () => {
  const { r, program, connection } = await paired([]);
  const asked = r.link.request(connection, { op: "tabs" });
  const m = await program.next();
  program.say({ type: "reply", id: m.type === "request" ? m.id : -1, error: "No such tab." });
  await expect(asked).rejects.toThrow("No such tab.");
  await r.close();
});

/** Cortex, also as an app's address with a port and with the dot a name may end in. */
const OURS = ["http://localhost/settings", "http://localhost./", "http://cortex.example.com.:8791/", "http://p3000.cortex.example.com:8791/"];

test("a site asks first even in Auto, runs once allowed, and stops at the next step once removed", async () => {
  const { r, theirs, task, say, connection } = await paired([use({ action: "open", url: MAIL }), done, use({ action: "read" }), done, ...OURS.flatMap((url) => [use({ action: "open", url }), done])]);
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
  const { r, theirs, task, say, connection } = await paired([done, use({ action: "open", url: MAIL }), done]);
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
