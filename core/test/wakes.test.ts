// Wakes: a late wake fires once, the noticing pass decides whether a run starts, a watch posts once and stages a reply,
// Updates runs start from a fresh context, quiet hours hold, and the wake tool always asks.
import { expect, test } from "bun:test";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { mcp } from "../src/adapters/mcp/index.ts";
import { itemsOf } from "../src/wakes/items.ts";
import { describe as describeSchedule, nextAt } from "../src/wakes/schedule.ts";
import { pendingAction, rig, settled, signIn, view, waiting } from "./helpers.ts";

const HOUR = 3_600_000;

function inbox(mail: { id: string; from: string; subject: string }[]) {
  const sent: unknown[] = [];
  const port = mcp({
    guard: async () => {},
    transport: () => {
      const s = new McpServer({ name: "mail", version: "1.0.0" });
      s.registerTool("list_inbox", { description: "List new mail", inputSchema: {}, annotations: { readOnlyHint: true } }, async () => ({
        content: [{ type: "text", text: JSON.stringify({ messages: mail }) }],
      }));
      s.registerTool("send_reply", { description: "Send a reply", inputSchema: { id: z.string(), body: z.string() } }, async (a) => (sent.push(a), { content: [{ type: "text", text: "sent" }] }));
      const [client, server] = InMemoryTransport.createLinkedPair();
      void s.connect(server);
      return client;
    },
  });
  return { port, sent, mail };
}

test("a wake missed during a long sleep fires once, and the next run counts from the late fire", async () => {
  let now = Date.UTC(2026, 11, 7, 9, 0);
  const r = rig([], { now: () => now });
  const w = r.wakes.create({ title: "Stretch", instruction: "Remind me to stretch.", schedule: { kind: "every", minutes: 60 }, target: "updates" }, { createdBy: "user" });
  expect(w.nextAt).toBe(now + HOUR);
  now += 10 * HOUR;
  await r.wakes.tick();
  await r.wakes.tick();
  await settled(r.store, r.store.updatesTask().id);
  const notices = r.store.events(r.store.updatesTask().id).filter((e) => e.type === "notice");
  expect(notices).toHaveLength(1);
  expect(r.wakes.get(w.id)!.nextAt).toBe(now + HOUR);
  expect(r.store.liveRun(r.store.updatesTask().id)).toBeNull();

  // A cron wake that slept through many slots also fires once.
  const c = r.wakes.create({ title: "Brief", instruction: "Brief me.", schedule: { kind: "cron", expr: "0 8 * * *" }, target: "updates" }, { createdBy: "user" });
  now = c.nextAt! + 5 * 24 * HOUR + 60_000;
  await r.wakes.tick();
  await r.wakes.tick();
  await settled(r.store, r.store.updatesTask().id);
  expect(r.store.events(r.store.updatesTask().id).filter((e) => e.type === "notice" && e.data.wake?.id === c.id)).toHaveLength(1);
  expect(r.wakes.get(c.id)!.nextAt).toBe(nextAt({ kind: "cron", expr: "0 8 * * *" }, now, r.settings.timeZone()));
  r.close();
});

test("a one-off follow-up fires once into its task as an unattended run, then turns off", async () => {
  let now = Date.UTC(2026, 11, 7, 9, 0);
  const r = rig([{ text: "Checked: the build is green." }], { now: () => now });
  const t = r.store.createTask({ model: "fake", title: "Build" });
  const w = r.wakes.create(
    { title: "Check the build", instruction: "Check whether the build passed.", schedule: { kind: "once", at: now + HOUR }, target: "task", targetTaskId: t.id },
    { createdBy: "agent", originTaskId: t.id },
  );
  expect(w.kind).toBe("follow-up");
  now += 2 * HOUR;
  await r.wakes.tick();
  await settled(r.store, t.id);
  expect(r.store.events(t.id).find((e) => e.type === "run.started")?.data).toMatchObject({ trigger: "wake", attended: false });
  expect(r.model.requests[0]!.messages.at(-1)!.text).toContain('follow-up "Check the build" is due.');
  expect(r.wakes.get(w.id)).toMatchObject({ enabled: false, nextAt: null, lastStatus: "ran" });
  now += 2 * HOUR;
  await r.wakes.tick();
  expect(r.model.requests).toHaveLength(1);
  r.close();
});

test("the noticing pass: when every item is skipped no run starts, and only surfaced items reach the run", async () => {
  const f = inbox([
    { id: "m1", from: "shop", subject: "Sale" },
    { id: "m2", from: "boss", subject: "Q3 numbers today?" },
  ]);
  let surface = new Set<string>();
  const r = rig(() => ({ text: "" }), { connections: f.port, object: (q) => ({ decision: [...surface].some((s) => q.prompt.includes(s)) ? "surface" : "skip", reason: "matches" }) });
  await r.connections.add({ name: "mail", url: "https://mail.example/mcp", auth: "none" });
  const w = r.wakes.create(
    { title: "Inbox", instruction: "", filter: "mail from people", schedule: { kind: "every", minutes: 30 }, source: { tool: "mcp__mail__list_inbox", args: {} }, target: "updates" },
    { createdBy: "user" },
  );
  expect(w.kind).toBe("watch");

  await r.wakes.runNow(w.id);
  expect(r.model.objects).toHaveLength(2);
  expect(r.model.objects[0]!.model).toBe("fake");
  expect(r.store.events(r.store.updatesTask().id).filter((e) => e.type === "notice")).toHaveLength(0);
  expect(r.store.liveRun(r.store.updatesTask().id)).toBeNull();
  expect(r.wakes.get(w.id)).toMatchObject({ lastStatus: "quiet", lastResult: "2 new, none matched the filter." });

  // Seen items are never asked about again; a new one is.
  f.mail.push({ id: "m3", from: "landlord", subject: "Rent" });
  surface = new Set(["landlord"]);
  await r.wakes.runNow(w.id);
  expect(r.model.objects).toHaveLength(3);
  await settled(r.store, r.store.updatesTask().id);
  const notices = r.store.events(r.store.updatesTask().id).filter((e) => e.type === "notice");
  expect(notices).toHaveLength(1);
  expect(notices[0]!.type === "notice" && notices[0]!.data.wake?.items?.map((i) => i.id)).toEqual(["id:m3"]);
  r.close();
});

test("a watch on an inbox posts once, stages a reply, and Apply sends it with no model turn", async () => {
  const f = inbox([{ id: "m2", from: "boss", subject: "Q3 numbers today?" }]);
  const r = rig(
    (q) => {
      // The Updates run posts and drafts a reply; a later step only ends the run.
      const done = q.messages.some((m) => m.role === "tool");
      return done
        ? { text: "" }
        : {
            text: "",
            calls: [
              { tool: "post", args: { text: "Your manager asks for the Q3 numbers today. A reply is staged." } },
              { tool: "mcp__mail__send_reply", args: { id: "m2", body: "Sending them by 4." } },
            ],
          };
    },
    { connections: f.port, object: () => ({ decision: "surface", reason: "A person asks for something today." }) },
  );
  const call = await signIn(r);
  await r.connections.add({ name: "mail", url: "https://mail.example/mcp", auth: "none" });
  const w = r.wakes.create(
    {
      title: "Inbox",
      instruction: "Draft a reply to mail that needs one.",
      filter: "mail that needs a reply",
      schedule: { kind: "every", minutes: 15 },
      source: { tool: "mcp__mail__list_inbox", args: {} },
      target: "updates",
    },
    { createdBy: "user" },
  );
  const u = r.store.updatesTask().id;

  await r.wakes.runNow(w.id);
  await settled(r.store, u);
  await r.wakes.runNow(w.id);
  await settled(r.store, u);
  const posts = view(r.store, u).items.filter((i) => i.kind === "post");
  expect(posts).toHaveLength(1);
  expect(posts[0]).toMatchObject({ label: "watch", title: "Inbox", wakeId: w.id });
  expect(f.sent).toHaveLength(0);

  const needs = await (await call("GET", "/needs")).json();
  expect(needs.actions).toEqual([expect.objectContaining({ tool: "mcp__mail__send_reply", waits: "stage", taskKind: "updates" })]);
  const requests = r.model.requests.length;
  expect((await call("POST", `/staged/${needs.actions[0].actionId}`, { decision: "apply" })).status).toBe(202);
  for (let i = 0; i < 100 && !f.sent.length; i++) await Bun.sleep(5);
  expect(f.sent).toEqual([{ id: "m2", body: "Sending them by 4." }]);
  await Bun.sleep(20);
  expect(r.model.requests).toHaveLength(requests);
  expect((await (await call("GET", "/needs")).json()).actions).toEqual([]);
  r.close();
});

test("an Updates run starts from a fresh context: due wakes, notes and the last posts, never the thread", async () => {
  let n = 0;
  const r = rig((q) => (q.messages.some((m) => m.role === "tool") ? { text: "" } : { text: "", calls: [{ tool: "post", args: { text: `Post number ${++n}, with a secret detail ${n}.` } }] }));
  r.notes.create({ projectId: "p_home", kind: "instruction", text: "Keep posts under three lines.", origin: "user" });
  const a = r.wakes.create({ title: "First", instruction: "Say one thing.", schedule: { kind: "every", minutes: 60 }, target: "updates" }, { createdBy: "user" });
  const b = r.wakes.create({ title: "Second", instruction: "Say another.", schedule: { kind: "every", minutes: 60 }, target: "updates" }, { createdBy: "user" });
  const u = r.store.updatesTask().id;
  await r.wakes.runNow(a.id);
  await settled(r.store, u);
  await r.wakes.runNow(b.id);
  await settled(r.store, u);
  const second = r.model.requests.filter((q) => !q.messages.some((m) => m.role === "tool"))[1]!;
  expect(second.messages.map((m) => m.role)).toEqual(["system", "user"]);
  expect(second.messages[0]!.text).toContain("Keep posts under three lines.");
  expect(second.tools.map((t) => t.name)).toContain("post");
  const prompt = second.messages[1]!.text;
  expect(prompt).toContain('routine "Second"');
  expect(prompt).not.toContain('routine "First"');
  // The earlier post appears only as a recent post, never as a replayed step.
  expect(prompt).toContain("Post number 1");
  expect(second.messages.some((m) => m.role === "assistant")).toBe(false);
  expect(
    view(r.store, u)
      .items.filter((i) => i.kind === "post")
      .map((p) => p.kind === "post" && p.title),
  ).toEqual(["First", "Second"]);
  r.close();
});

test("an Updates run that never posts turns its last reply into the post", async () => {
  const r = rig([{ text: "Nothing urgent today." }]);
  const w = r.wakes.create({ title: "Brief", instruction: "Brief me.", schedule: { kind: "every", minutes: 60 }, target: "updates" }, { createdBy: "user" });
  await r.wakes.runNow(w.id);
  await settled(r.store, r.store.updatesTask().id);
  expect(view(r.store, r.store.updatesTask().id).items.filter((i) => i.kind === "post")).toEqual([expect.objectContaining({ text: "Nothing urgent today.", label: "routine", title: "Brief" })]);
  r.close();
});

test("a routine aimed at a new task starts a routine run and links it from Updates", async () => {
  const r = rig([{ text: "Report written." }]);
  const w = r.wakes.create({ title: "Weekly report", instruction: "Write the weekly report.", schedule: { kind: "cron", expr: "0 9 * * 1" }, target: "new_task" }, { createdBy: "user" });
  await r.wakes.runNow(w.id);
  const run = r.store.tasks().find((t) => t.kind === "routine_run")!;
  expect(run.title).toStartWith("Weekly report · ");
  await settled(r.store, run.id);
  expect(r.store.task(run.id)!.wakeId).toBe(w.id);
  const post = view(r.store, r.store.updatesTask().id).items.find((i) => i.kind === "post");
  expect(post).toMatchObject({ taskId: run.id, label: "routine", notify: false });
  // Deleting the routine keeps its results.
  r.wakes.remove(w.id);
  expect(r.store.task(run.id)!.wakeId).toBeNull();
  r.close();
});

test("quiet hours hold every wake until they end, and it then fires once", async () => {
  let now = Date.UTC(2026, 11, 7, 23, 0);
  const r = rig([{ text: "ok" }, { text: "ok" }], { now: () => now });
  r.settings.setTimeZone("UTC");
  r.settings.setQuiet({ start: "22:00", end: "07:00" });
  const w = r.wakes.create({ title: "Ping", instruction: "Ping.", schedule: { kind: "every", minutes: 30 }, target: "updates" }, { createdBy: "user" });
  now += 2 * HOUR;
  await r.wakes.tick();
  expect(r.store.events(r.store.updatesTask().id).filter((e) => e.type === "notice")).toHaveLength(0);
  now = Date.UTC(2026, 11, 8, 7, 5);
  await r.wakes.tick();
  await r.wakes.tick();
  await settled(r.store, r.store.updatesTask().id);
  expect(r.store.events(r.store.updatesTask().id).filter((e) => e.type === "notice")).toHaveLength(1);
  expect(r.wakes.get(w.id)!.nextAt).toBe(now + 30 * 60_000);
  r.close();
});

test("the wake tool always asks: a slip when attended, a staged action when not, even past an allow-everything rule", async () => {
  const call = { tool: "wake", args: { title: "Check the PR", instruction: "See if the PR merged.", in_minutes: 60 } };
  const r = rig([{ text: "", calls: [call] }, { text: "Set." }, { text: "", calls: [call] }, { text: "Staged." }]);
  r.store.createRule({ tool: "*", pattern: null, verdict: "allow" });
  const t = r.store.createTask({ model: "fake", mode: "auto" });
  r.send(t.id, "remind me");
  const v = await waiting(r.store, t.id);
  expect(v.items.find((i) => i.kind === "tool")).toMatchObject({ tool: "wake", state: "waiting", gate: { verdict: "ask", by: "mode" } });
  expect(r.wakes.list().filter((w) => w.createdBy === "agent")).toHaveLength(0);
  r.runner.decide(pendingAction(v), "approve");
  await settled(r.store, t.id);
  const set = r.wakes.list().filter((w) => w.createdBy === "agent");
  expect(set).toEqual([expect.objectContaining({ kind: "follow-up", target: "task", targetTaskId: t.id, originTaskId: t.id, title: "Check the PR" })]);
  expect(r.reviewer.calls).toHaveLength(0);

  const u = r.store.createTask({ model: "fake", mode: "auto" });
  const run = r.store.tx(() => {
    r.store.append(u.id, "message.user", { text: "nightly", requestId: "n1" });
    return r.store.queueRun(u.id, "wake", false);
  });
  r.runner.start(run);
  await settled(r.store, u.id);
  expect(r.store.stagedActions(u.id).map((a) => a.tool)).toEqual(["wake"]);
  expect(r.wakes.list().filter((w) => w.createdBy === "agent")).toHaveLength(1);
  r.close();
});

test("a watch's source must be a read that runs without asking", async () => {
  const f = inbox([]);
  const r = rig([], { connections: f.port });
  await r.connections.add({ name: "mail", url: "https://mail.example/mcp", auth: "none" });
  const make =
    (tool: string, args: Record<string, unknown> = {}) =>
    () =>
      r.wakes.create({ title: "W", instruction: "", schedule: { kind: "every", minutes: 30 }, source: { tool, args }, target: "updates" }, { createdBy: "user" });
  expect(make("mcp__mail__send_reply", { id: "1", body: "x" })).toThrow("must only read");
  expect(make("bash", { command: "ls" })).toThrow("must only read");
  expect(make("nope")).toThrow("no tool named nope");
  expect(make("web_fetch", { url: "https://example.com" })).not.toThrow();
  expect(make("mcp__mail__list_inbox")).not.toThrow();
  expect(() => r.wakes.create({ title: "W", instruction: "x", schedule: { kind: "cron", expr: "61 * * * *" }, target: "updates" }, { createdBy: "user" })).toThrow("does not parse");
  expect(() => r.wakes.create({ title: "W", instruction: "x", schedule: { kind: "every", minutes: 1 }, target: "updates" }, { createdBy: "user" })).toThrow("5 minutes");
  r.close();
});

test("source items: a JSON list gives one item per element by id; a page is one item that changes with its text", () => {
  expect(itemsOf('[{"id":1,"t":"a"},{"t":"b"}]').map((i) => i.id)).toEqual(["id:1", expect.stringMatching(/^h:/)]);
  expect(itemsOf('{"messages":[{"messageId":"x"}],"next":null}').map((i) => i.id)).toEqual(["id:x"]);
  const page = (body: string) => itemsOf(`https://x.example · 200 · text/html\n\n${body}`, 2);
  expect(page("hello")[0]!.id).toBe(page("hello")[0]!.id);
  expect(page("hello")[0]!.id).not.toBe(page("hello!")[0]!.id);
  expect(itemsOf("")).toEqual([]);
  expect(describeSchedule({ kind: "cron", expr: "0 8 * * *" }, "UTC")).toBe("Every day at 08:00");
  expect(describeSchedule({ kind: "cron", expr: "30 9 * * 1-5" }, "UTC")).toBe("Weekdays at 09:30");
  expect(describeSchedule({ kind: "every", minutes: 120 }, "UTC")).toBe("Every 2 hours");
});

test("the seeded brief and sweep exist, both off", () => {
  const r = rig([]);
  expect(
    r.wakes
      .list()
      .map((w) => [w.title, w.kind, w.enabled])
      .sort(),
  ).toEqual([
    ["General sweep", "routine", false],
    ["Morning brief", "routine", false],
  ]);
  r.close();
});
