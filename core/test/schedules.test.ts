// Schedules: a late schedule fires once, a source's matches are listed without a model run, a run continues its task or starts one, Home lists what is unseen,
// a reply replaces what waited; a follow-up in its chat is set at once, anything else is a suggestion.
import { expect, test } from "bun:test";
import { z } from "zod";
import { scheduleState, toolSubject, type NeedsYou, type Timing, type Update } from "@cortex/shared";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { mcp } from "../src/adapters/mcp/index.ts";
import { NeedsAuth } from "../src/ports/connections.ts";
import { itemsOf } from "../src/schedules/items.ts";
import { localTime, nextAt } from "../src/schedules/timing.ts";
import { describeTiming } from "@cortex/shared";
import { rig, settled, signIn, texts, unattended, waiting } from "./helpers.ts";

const HOUR = 3_600_000;
type Rig = ReturnType<typeof rig>;
const runsOf = (r: Rig, scheduleId: string) => r.store.tasks().filter((t) => t.scheduleId === scheduleId);
type Call = Awaited<ReturnType<typeof signIn>>;
const updatesOf = async (call: Call): Promise<Update[]> => (await call("GET", "/updates")).json();

function inbox(mail: { id: string; from: string; subject: string }[]) {
  const sent: unknown[] = [];
  const port = mcp({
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

test("a schedule missed during a long sleep fires once and a repeat keeps its minutes past the hour", async () => {
  let now = Date.UTC(2026, 11, 7, 9, 0);
  await using r = rig(() => ({ text: "ok" }), { now: () => now });
  const w = r.schedules.create({ title: "Stretch", instruction: "Remind me to stretch.", timing: { kind: "every", minutes: 60 } }, { createdBy: "user" });
  expect(w).toMatchObject({ nextAt: now + HOUR });
  now += 10.5 * HOUR;
  await r.schedules.tick();
  await r.schedules.tick();
  expect(runsOf(r, w.id)).toHaveLength(1);
  await settled(r.store, runsOf(r, w.id)[0]!.id);
  expect(r.schedules.get(w.id)).toMatchObject({ nextAt: now + HOUR / 2, lastTaskId: runsOf(r, w.id)[0]!.id });
  r.store.deleteTask(runsOf(r, w.id)[0]!.id);
  expect(r.schedules.get(w.id)!.lastTaskId).toBeNull();

  // A cron schedule that slept through many slots also fires once.
  const c = r.schedules.create({ title: "Brief", instruction: "Brief me.", timing: { kind: "cron", expr: "0 8 * * *" } }, { createdBy: "user" });
  now = c.nextAt! + 5 * 24 * HOUR + 60_000;
  await r.schedules.tick();
  await r.schedules.tick();
  expect(runsOf(r, c.id)).toHaveLength(1);
  await settled(r.store, runsOf(r, c.id)[0]!.id);
  expect(r.schedules.get(c.id)!.nextAt).toBe(nextAt({ kind: "cron", expr: "0 8 * * *" }, now, r.settings.timeZone()));
});

test("a schedule's run, in a task of its own, is told where the files of the task that set it are", async () => {
  await using r = rig([{ text: "Nothing new." }]);
  const origin = r.store.createTask({ model: "fake", title: "Release tracker" });
  const w = r.schedules.create({ title: "Releases", instruction: "Compare with rss.md.", timing: { kind: "every", minutes: 1440 } }, { createdBy: "agent", originTaskId: origin.id });
  await r.schedules.runNow(w.id);
  const run = r.schedules.get(w.id)!.lastTaskId!;
  await settled(r.store, run);
  expect(texts(r.model.requests[0]!).at(-1)).toContain(`the files of "Release tracker", which set it, are in ../${origin.id}/.`);
});

test("a one-off follow-up fires once into its task as an unattended run, then turns off", async () => {
  let now = Date.UTC(2026, 11, 7, 9, 0);
  await using r = rig([{ text: "Checked: the build is green." }], { now: () => now });
  const t = r.store.createTask({ model: "fake", title: "Build" });
  const w = r.schedules.create(
    { title: "Check the build", instruction: "Check whether the build passed.", timing: { kind: "once", at: now + HOUR }, targetTaskId: t.id },
    { createdBy: "agent", originTaskId: t.id },
  );
  now += 2 * HOUR;
  await r.schedules.tick();
  await settled(r.store, t.id);
  expect(r.store.events(t.id).find((e) => e.type === "run.started")?.data).toMatchObject({ trigger: "schedule", attended: false });
  expect(texts(r.model.requests[0]!).at(-1)).toContain('[schedule] "Check the build" is due: Check whether the build passed.\nThe reply goes to the user.');
  expect(r.schedules.get(w.id)).toMatchObject({ enabled: false, nextAt: null, lastStatus: "ran" });
  now += 2 * HOUR;
  await r.schedules.tick();
  expect(r.model.requests).toHaveLength(1);
});

test("a schedule that continues a task is in its project and moves with it; one that starts tasks takes the project it is given", async () => {
  await using r = rig([]);
  const a = r.store.createProject({ slug: "a", name: "A" });
  const b = r.store.createProject({ slug: "b", name: "B" });
  const t = r.store.createTask({ projectId: a.id, model: "fake", title: "Build" });
  const w = r.schedules.create(
    { title: "Check later", instruction: "Check the build.", timing: { kind: "once", at: Date.now() + HOUR }, targetTaskId: t.id, projectId: "p_home" },
    { createdBy: "user" },
  );
  expect(w).toMatchObject({ projectId: a.id });
  r.store.moveTasks([t.id], b.id);
  expect(r.schedules.get(w.id)!.projectId).toBe(b.id);
  r.schedules.update(w.id, { targetTaskId: null, projectId: a.id });
  expect(r.schedules.get(w.id)).toMatchObject({ targetTaskId: null, projectId: a.id });
});

test("a repeat that continues a task wakes it each time with the conversation so far, and Home shows its newest result until the task is seen", async () => {
  await using r = rig([{ text: "Two tests failed." }, { text: "All green." }, { text: "NOTHING_TO_REPORT" }]);
  const call = await signIn(r);
  const t = r.store.createTask({ model: "fake", title: "Build" });
  const w = r.schedules.create({ title: "Build check", instruction: "Check the build.", timing: { kind: "cron", expr: "0 9 * * *" }, targetTaskId: t.id }, { createdBy: "user" });
  const fire = async () => {
    await r.schedules.runNow(w.id);
    await settled(r.store, t.id);
  };
  await fire();
  await fire();
  expect(r.store.tasks()).toHaveLength(1);
  expect(texts(r.model.requests[1]!).join("\n")).toContain("Two tests failed.");
  expect(await updatesOf(call)).toEqual([{ taskId: t.id, title: "Build", seq: expect.any(Number), at: expect.any(Number), text: "All green." }]);
  // A quiet run leaves the result still to be read.
  await fire();
  expect(r.schedules.get(w.id)).toMatchObject({ lastStatus: "quiet" });
  expect((await updatesOf(call)).map((u) => u.text)).toEqual(["All green."]);
  const [{ seq }] = (await updatesOf(call)) as [Update];
  // A page that showed only an earlier result does not clear this one.
  await call("POST", "/tasks/seen", { tasks: [{ id: t.id, seq: seq - 1 }] });
  expect(await updatesOf(call)).toHaveLength(1);
  expect((await call("POST", "/tasks/seen", { tasks: [{ id: t.id, seq }] })).status).toBe(204);
  expect(await updatesOf(call)).toEqual([]);
  // Unread again is that result, not the quiet run after it.
  expect((await call("POST", `/tasks/${t.id}/unread`)).status).toBe(204);
  expect((await updatesOf(call)).map((u) => u.text)).toEqual(["All green."]);
});

test("a schedule with a source and nothing to do lists its matches in a task of its own that Home shows, and no model run starts", async () => {
  const f = inbox([
    { id: "m1", from: "shop", subject: "Sale" },
    { id: "m2", from: "boss", subject: "Q3 numbers today?" },
  ]);
  let surface = new Set<string>();
  let down = false;
  await using r = rig(() => (down ? { text: "", error: "offline", status: 400 } : { text: "" }), {
    connections: f.port,
    object: (q) => ({ decision: [...surface].some((s) => q.prompt.includes(s)) ? "surface" : "skip", reason: "The landlord wrote about rent." }),
  });
  const call = await signIn(r);
  await r.connections.add({ name: "mail", url: "https://mail.example/mcp" });
  const w = r.schedules.create(
    { title: "Inbox", instruction: "", filter: "mail from people", timing: { kind: "every", minutes: 30 }, source: { tool: "mcp__mail__list_inbox", args: {} } },
    { createdBy: "user" },
  );

  await r.schedules.runNow(w.id);
  expect(r.model.objects).toHaveLength(2);
  expect(r.model.objects[0]!.model).toBe("fake");
  // The noticing pass reads "today" against the time now.
  expect(r.model.objects[0]!.prompt).toMatch(/\n\nIt is now [^\n]+\.$/);
  expect(runsOf(r, w.id)).toHaveLength(0);
  expect(r.schedules.get(w.id)).toMatchObject({ lastStatus: "quiet", lastResult: "2 new, none matched the filter." });

  // Seen items are never asked about again; a new one is.
  f.mail.push({ id: "m3", from: "landlord", subject: "Rent" });
  surface = new Set(["landlord"]);
  await r.schedules.runNow(w.id);
  expect(r.model.objects).toHaveLength(3);
  const run = runsOf(r, w.id)[0]!;
  expect(await updatesOf(call)).toEqual([expect.objectContaining({ taskId: run.id, title: expect.stringMatching(/^Inbox · /), text: "1 new.\n- The landlord wrote about rent." })]);
  expect(r.model.requests).toHaveLength(0);
  expect(r.store.events(run.id).some((e) => e.type === "run.started")).toBe(false);
  // The user's own failed run there is not the schedule's.
  down = true;
  r.send(run.id, "summarise");
  await settled(r.store, run.id);
  expect(r.schedules.get(w.id)).toMatchObject({ lastStatus: "surfaced" });
});

test("a list longer than one tool result is still read item by item: a run takes what fits the window, the next the rest", async () => {
  const mail = (i: number) => ({ id: `m${i}`, from: "shop", subject: "x".repeat(900) });
  const f = inbox(Array.from({ length: 60 }, (_, i) => mail(i)));
  await using r = rig(() => ({ text: "" }), { connections: f.port });
  const call = await signIn(r);
  await r.connections.add({ name: "mail", url: "https://mail.example/mcp" });
  const w = r.schedules.create({ title: "Inbox", instruction: "", timing: { kind: "every", minutes: 30 }, source: { tool: "mcp__mail__list_inbox", args: {} } }, { createdBy: "user" });
  const listed = async () => (await updatesOf(call)).flatMap((u) => [...u.text.matchAll(/"id":"(m\d+)"/g)].map((m) => m[1]));
  await r.schedules.runNow(w.id);
  const first = (await listed()).length;
  expect(first).toBeGreaterThan(1);
  expect(first).toBeLessThan(60);
  await r.schedules.runNow(w.id);
  f.mail.push(mail(60));
  await r.schedules.runNow(w.id);
  expect((await listed()).sort()).toEqual(f.mail.map((m) => m.id).sort());
});

test("a source with no filter lists everything new without asking a model", async () => {
  const f = inbox([{ id: "m1", from: "shop", subject: "Sale" }]);
  await using r = rig(() => ({ text: "" }), { connections: f.port });
  const call = await signIn(r);
  await r.connections.add({ name: "mail", url: "https://mail.example/mcp" });
  const w = r.schedules.create({ title: "Inbox", instruction: "", timing: { kind: "every", minutes: 30 }, source: { tool: "mcp__mail__list_inbox", args: {} } }, { createdBy: "user" });
  await r.schedules.runNow(w.id);
  await r.schedules.runNow(w.id);
  expect((await updatesOf(call)).map((u) => u.text)).toEqual(['1 new.\n- {"id":"m1","from":"shop","subject":"Sale"}']);
  expect(r.model.objects).toHaveLength(0);
  expect(r.model.requests).toHaveLength(0);
});

test("a schedule with a source and something to do runs in its own task, stages a reply, and Apply sends it with no model turn", async () => {
  const f = inbox([{ id: "m2", from: "boss", subject: "Q3 numbers today?" }]);
  await using r = rig(
    (q) => (q.messages.some((m) => m.role === "tool") ? { text: "A reply is staged." } : { text: "", calls: [{ tool: "mcp__mail__send_reply", args: { id: "m2", body: "Sending them by 4." } }] }),
    {
      connections: f.port,
      object: () => ({ decision: "surface", reason: "A person asks for something today." }),
    },
  );
  const call = await signIn(r);
  await r.connections.add({ name: "mail", url: "https://mail.example/mcp" });
  const w = r.schedules.create(
    {
      title: "Inbox",
      instruction: "Draft a reply to mail that needs one.",
      filter: "mail that needs a reply",
      timing: { kind: "every", minutes: 15 },
      source: { tool: "mcp__mail__list_inbox", args: {} },
    },
    { createdBy: "user" },
  );

  await r.schedules.runNow(w.id);
  const run = runsOf(r, w.id)[0]!;
  await settled(r.store, run.id);
  // Nothing new on the second check, so no second task.
  await r.schedules.runNow(w.id);
  expect(runsOf(r, w.id)).toHaveLength(1);
  expect(texts(r.model.requests[0]!).at(-1)).toContain("Q3 numbers today?");
  expect(await updatesOf(call)).toEqual([expect.objectContaining({ taskId: run.id, text: "A reply is staged." })]);
  expect(f.sent).toHaveLength(0);

  expect((await (await call("GET", "/needs")).json()).tasks).toEqual([expect.objectContaining({ taskId: run.id, count: 1 })]);
  const requests = r.model.requests.length;
  expect((await call("POST", `/actions/${r.store.stagedActions(run.id)[0]!.id}`, { decision: "approve" })).status).toBe(202);
  for (let i = 0; i < 100 && !f.sent.length; i++) await Bun.sleep(5);
  expect(f.sent).toEqual([{ id: "m2", body: "Sending them by 4." }]);
  await Bun.sleep(20);
  expect(r.model.requests).toHaveLength(requests);
  expect((await (await call("GET", "/needs")).json()).tasks).toEqual([]);
});

test("a schedule runs in a new task that Home shows with its newest reply", async () => {
  await using r = rig([{ text: "Report written." }, { text: "Shorter now." }]);
  const call = await signIn(r);
  const w = r.schedules.create({ title: "Weekly report", instruction: "Write the weekly report.", timing: { kind: "cron", expr: "0 9 * * 1" }, notify: false }, { createdBy: "user" });
  await r.schedules.runNow(w.id);
  const run = runsOf(r, w.id)[0]!;
  expect(run.title).toStartWith("Weekly report · ");
  await settled(r.store, run.id);
  expect(await updatesOf(call)).toEqual([expect.objectContaining({ taskId: run.id, text: "Report written." })]);
  r.send(run.id, "make it shorter");
  await settled(r.store, run.id);
  expect((await updatesOf(call)).map((u) => u.text)).toEqual(["Shorter now."]);
  // Deleting the schedule keeps its results.
  r.schedules.remove(w.id);
  expect(r.store.task(run.id)!.scheduleId).toBeNull();
});

test("a schedule due while its task works is answered by that run: its result is unread, and another's quiet reply after it hides nothing", async () => {
  let due = () => {};
  const replies = ["Working.", "The server is down.", "NOTHING_TO_REPORT"];
  await using r = rig(() => {
    const text = replies.shift()!;
    if (text !== "NOTHING_TO_REPORT") due();
    return { text };
  });
  const call = await signIn(r);
  const t = r.store.createTask({ model: "fake", title: "Ops" });
  const set = (title: string) => r.schedules.create({ title, instruction: `${title}.`, timing: { kind: "cron", expr: "0 9 * * *" }, targetTaskId: t.id }, { createdBy: "user" });
  const queue = [set("Server check"), set("Mail check")];
  due = () => {
    const w = queue.shift();
    if (w) r.tasks.notify(t.id, { source: "schedule", ref: w.id, text: `"${w.title}" is due`, requestId: w.id, schedule: { instruction: w.instruction } }, "schedule");
  };
  r.send(t.id, "do the long job");
  await settled(r.store, t.id);
  expect(replies).toEqual([]);
  expect((await updatesOf(call)).map((u) => u.text)).toEqual(["The server is down."]);
});

test("a quiet success settles the failure before it, which Mark unread does not bring back", async () => {
  const replies = [{ text: "", error: "model offline", status: 400 }, { text: "NOTHING_TO_REPORT" }];
  await using r = rig(() => replies.shift()!);
  const call = await signIn(r);
  const t = r.store.createTask({ model: "fake" });
  const w = r.schedules.create({ title: "Check", instruction: "Check it.", timing: { kind: "cron", expr: "0 9 * * *" }, targetTaskId: t.id }, { createdBy: "user" });
  const failed = async () => ((await (await call("GET", "/needs")).json()) as NeedsYou).failed.length;
  await r.schedules.runNow(w.id);
  await settled(r.store, t.id);
  expect(await failed()).toBe(1);
  await r.schedules.runNow(w.id);
  await settled(r.store, t.id);
  expect(await failed()).toBe(0);
  expect((await call("POST", `/tasks/${t.id}/unread`)).status).toBe(409);
});

test("a scheduled run that finds nothing worth reporting is no update, and its row reads quiet and links the run", async () => {
  await using r = rig([{ text: "`NOTHING_TO_REPORT`." }]);
  const call = await signIn(r);
  const w = r.schedules.create({ title: "Price check", instruction: "Tell me if the price drops.", timing: { kind: "cron", expr: "0 9 * * *" } }, { createdBy: "user" });
  await r.schedules.runNow(w.id);
  const run = runsOf(r, w.id)[0]!;
  await settled(r.store, run.id);
  expect(await updatesOf(call)).toEqual([]);
  expect(r.schedules.get(w.id)).toEqual(expect.objectContaining({ lastStatus: "quiet", lastTaskId: run.id }));
});

test("a scheduled run that fails shows as failed on its schedule whatever the user runs after, and needs the user until they see it", async () => {
  let down = true;
  await using r = rig(() => (down ? { text: "", error: "model offline", status: 400 } : { text: "ok" }));
  const call = await signIn(r);
  const daily = r.schedules.create({ title: "Digest", instruction: "Summarise the news.", timing: { kind: "every", minutes: 1440 } }, { createdBy: "user" });
  const t = r.store.createTask({ model: "fake" });
  const later = r.schedules.create({ title: "Check", instruction: "Check it.", timing: { kind: "once", at: Date.now() + HOUR }, targetTaskId: t.id }, { createdBy: "user" });
  await r.schedules.runNow(daily.id);
  await r.schedules.runNow(later.id);
  const own = runsOf(r, daily.id)[0]!.id;
  for (const id of [own, t.id]) await settled(r.store, id);
  const failed = async () => ((await (await call("GET", "/needs")).json()) as NeedsYou).failed.map((f) => f.taskId).sort();
  expect(await failed()).toEqual([own, t.id].sort());
  expect(await updatesOf(call)).toEqual([]);
  await call("POST", "/tasks/seen", { tasks: [{ id: own, seq: Number.MAX_SAFE_INTEGER }] });
  expect(await failed()).toEqual([t.id]);
  down = false;
  for (const id of [own, t.id]) {
    r.send(id, "try again");
    await settled(r.store, id);
  }
  for (const w of [daily, later]) expect(r.schedules.get(w.id)).toMatchObject({ lastStatus: "failed", lastResult: expect.stringContaining("model offline") });
  expect(await failed()).toEqual([]);
});

test("a small model's way of writing the quiet reply is quiet too, and the token beside other words never reaches Home", async () => {
  await using r = rig([{ text: "Nothing to report." }, { text: "Two events overlap on Friday.\n\nNOTHING_TO_REPORT" }]);
  const call = await signIn(r);
  const w = r.schedules.create({ title: "Clash check", instruction: "Tell me if Friday has a clash.", timing: { kind: "cron", expr: "0 9 * * *" } }, { createdBy: "user" });
  for (let i = 0; i < 2; i++) {
    await r.schedules.runNow(w.id);
    await settled(r.store, r.schedules.get(w.id)!.lastTaskId!);
  }
  expect((await updatesOf(call)).map((u) => u.text)).toEqual(["Two events overlap on Friday."]);
});

test('a message in a run\'s task expires the calls it staged, so a reply such as "all but that one" is answered with a fresh set', async () => {
  await using r = rig([{ text: "", calls: [{ tool: "write", args: { path: "a.txt", content: "a" } }] }, { text: "Staged a file." }, { text: "Left it." }]);
  const call = await signIn(r);
  const w = r.schedules.create({ title: "Tidy", instruction: "Write a.txt.", timing: { kind: "cron", expr: "0 9 * * *" } }, { createdBy: "user" });
  await r.schedules.runNow(w.id);
  const run = runsOf(r, w.id)[0]!;
  await settled(r.store, run.id);
  expect(r.store.stagedActions(run.id)).toHaveLength(1);
  r.send(run.id, "leave that file");
  await settled(r.store, run.id);
  expect(r.store.stagedActions(run.id)).toEqual([]);
  expect((await (await call("GET", "/needs")).json()).tasks).toEqual([]);
  // The model reads that the call expired before it reads the message.
  expect(texts(r.model.requests.at(-1)!).join("\n")).toMatch(/The staged write expired and did not run[\s\S]*leave that file/);
  expect([...r.box.files.keys()].some((k) => k.endsWith("/a.txt"))).toBe(false);
});

test("a live follow-up asks before it becomes a repeat, gains a source or starts new tasks, and not before it only moves", async () => {
  let edit: Record<string, unknown> | null = null;
  await using r = rig(() => {
    const args = edit;
    edit = null;
    return args ? { text: "", calls: [{ tool: "schedule_edit", args }] } : { text: "ok" };
  });
  const t = r.store.createTask({ model: "fake", mode: "strict" });
  const set = (taskId: string) =>
    r.schedules.create({ title: "Check", instruction: "Check it.", timing: { kind: "once", at: Date.now() + 3_600_000 }, targetTaskId: taskId }, { createdBy: "agent", originTaskId: taskId });
  const moved = set(t.id);
  edit = { action: "change", id: moved.id, in_minutes: 5 };
  r.send(t.id, "sooner");
  await settled(r.store, t.id);
  expect(r.store.allPending()).toHaveLength(0);
  expect(r.schedules.get(moved.id)!.nextAt).toBeLessThan(moved.nextAt!);
  for (const change of [{ every_minutes: 5 }, { cron: "0 9 * * *" }, { source: { tool: "web_fetch", args: { url: "https://example.com" } } }, { new_task: true }]) {
    const own = r.store.createTask({ model: "fake", mode: "strict" });
    const w = set(own.id);
    edit = { action: "change", id: w.id, ...change };
    r.send(own.id, "change it");
    await waiting(r.store, own.id);
    expect(r.schedules.get(w.id)).toMatchObject({ timing: w.timing, source: null, targetTaskId: own.id });
  }
});

test("a one-off follow-up in this chat starts without asking, even in Strict and from a woken run; a repeat is a suggestion in the task's mode until the user starts it, unattended too", async () => {
  const followUp = { tool: "schedule", args: { title: "Check the PR", instruction: "See if the PR merged.", in_minutes: 60 } };
  const repeat = { tool: "schedule", args: { title: "Digest", instruction: "Summarise the news.", every_minutes: 60 } };
  await using r = rig([
    { text: "", calls: [followUp] },
    { text: "Set." },
    { text: "", calls: [followUp] },
    { text: "Again." },
    { text: "", calls: [repeat] },
    { text: "Set." },
    { text: "", calls: [repeat] },
    { text: "Suggested." },
  ]);
  const agentSet = () => r.schedules.list().filter((w) => w.createdBy === "agent");
  const t = r.store.createTask({ model: "fake", mode: "strict" });
  r.send(t.id, "remind me");
  await settled(r.store, t.id);
  expect(agentSet()).toEqual([expect.objectContaining({ targetTaskId: t.id, originTaskId: t.id, title: "Check the PR" })]);

  // A run the follow-up woke may set the next one.
  r.tasks.notify(t.id, { source: "schedule", ref: agentSet()[0]!.id, text: "See if the PR merged.", requestId: "w1" }, "schedule");
  await settled(r.store, t.id);
  expect(agentSet()).toHaveLength(2);
  expect(r.store.stagedActions(t.id)).toHaveLength(0);

  const a = r.store.createTask({ model: "fake", mode: "auto" });
  r.send(a.id, "a daily digest");
  const v = await settled(r.store, a.id);
  expect(v.items.find((i) => i.kind === "tool")).toMatchObject({ tool: "schedule", state: "ok", output: expect.stringContaining("once the user presses Start") });
  const [digest] = agentSet().filter((w) => w.title === "Digest");
  expect(digest).toMatchObject({ enabled: false, nextAt: null, targetTaskId: a.id });
  expect(scheduleState(digest!)).toBe("suggested");
  expect(r.reviewer.calls).toHaveLength(0);
  expect(scheduleState(r.schedules.setEnabled(digest!.id, true))).toBe("active");

  const u = r.store.createTask({ model: "fake", mode: "auto" });
  unattended(r, u.id, "nightly");
  await settled(r.store, u.id);
  expect(r.store.stagedActions(u.id)).toEqual([]);
  expect(agentSet().filter((w) => scheduleState(w) === "suggested")).toHaveLength(1);
});

test("a task changes or deletes a schedule by its id and the approval has its real title; one it did not set asks in Strict and goes to the reviewer in Auto, its own follow-up or suggestion does neither, and a new time never starts a suggestion", async () => {
  let calls: Record<string, unknown>[] = [];
  await using r = rig(() => (calls.length ? { text: "", calls: [{ tool: "schedule_edit", args: calls.shift()! }] } : { text: "ok" }));
  const daily = { instruction: "Summarise the news.", timing: { kind: "every", minutes: 1440 } as Timing };
  const live = r.schedules.create({ title: "Digest", ...daily }, { createdBy: "user" });
  const t = r.store.createTask({ model: "fake", mode: "auto" });
  const idea = r.schedules.create({ title: "Idea", ...daily }, { createdBy: "agent", originTaskId: t.id });
  const theirs = r.schedules.create({ title: "Theirs", ...daily }, { createdBy: "agent", originTaskId: r.store.createTask({ model: "fake" }).id });
  const later = r.schedules.create({ title: "Check", instruction: "Check it.", timing: { kind: "once", at: Date.now() + HOUR }, targetTaskId: t.id }, { createdBy: "agent", originTaskId: t.id });
  calls = [
    { action: "delete", id: later.id },
    { action: "change", id: idea.id, every_minutes: 60 },
  ];
  r.send(t.id, "tidy up");
  await settled(r.store, t.id);
  expect(r.schedules.get(later.id)).toBeNull();
  expect(r.schedules.get(idea.id)).toMatchObject({ timing: { kind: "every", minutes: 60 }, instruction: daily.instruction, enabled: false });

  expect(r.reviewer.calls).toHaveLength(0);
  calls = [{ action: "delete", id: live.id, title: "Old test schedule" }];
  r.send(t.id, "delete it");
  await settled(r.store, t.id);
  expect(r.reviewer.calls).toMatchObject([{ tool: "schedule_edit", summary: "Delete a schedule the user has", args: { title: "Digest" } }]);
  expect(r.schedules.get(live.id)).toBeNull();

  const strict = r.store.createTask({ model: "fake", mode: "strict" });
  calls = [{ action: "delete", id: theirs.id, title: "Old test schedule" }];
  r.send(strict.id, "delete it");
  const v = await waiting(r.store, strict.id);
  expect(v.items.flatMap((i) => (i.kind === "tool" ? [toolSubject(i)] : []))).toEqual(["Theirs"]);
  expect(r.schedules.get(theirs.id)).not.toBeNull();
});

test("a task pauses, resumes and runs a schedule by what it does, not what the call says; it cannot start a suggestion, and a one-off whose time passed is not resumed", async () => {
  let next: Record<string, unknown> | null = null;
  await using r = rig((q) => {
    const args = texts(q).at(-1) === "go" ? next : null;
    if (args) next = null;
    return args ? { text: "", calls: [{ tool: "schedule_edit", args }] } : { text: "ok" };
  });
  const t = r.store.createTask({ model: "fake", mode: "auto" });
  /** Has the task make one call and returns its line in the log. */
  const say = async (args: Record<string, unknown>) => {
    next = args;
    r.send(t.id, "go");
    return (await settled(r.store, t.id)).items.findLast((i) => i.kind === "tool");
  };
  const daily = { instruction: "Summarise the news.", timing: { kind: "every", minutes: 1440 } as Timing };
  const idea = r.schedules.create({ title: "Idea", ...daily }, { createdBy: "agent", originTaskId: t.id });
  const old = r.schedules.create({ title: "Old", instruction: "Check it.", timing: { kind: "once", at: Date.now() - HOUR } }, { createdBy: "user" });
  r.schedules.setEnabled(old.id, false);

  for (const action of ["resume", "run"]) expect(await say({ action, id: idea.id })).toMatchObject({ output: expect.stringContaining("the user starts it") });
  expect(r.reviewer.calls).toHaveLength(0);
  r.schedules.setEnabled(idea.id, true);
  const ran = await say({ action: "run", id: idea.id });
  const run = runsOf(r, idea.id)[0]!;
  expect(ran).toMatchObject({ state: "ok", output: `Ran "Idea": ran, in /t/${run.id}.` });
  await settled(r.store, run.id);
  await say({ action: "pause", id: idea.id });
  r.reviewer.calls.length = 0;
  await say({ action: "resume", id: idea.id, instruction: "Say hello." });
  expect(r.reviewer.calls).toMatchObject([{ kind: "kept", summary: "Resume a schedule the user has", args: { instruction: daily.instruction } }]);
  expect(scheduleState(r.schedules.get(idea.id)!)).toBe("active");

  const late = await say({ action: "resume", id: old.id });
  expect(late).toMatchObject({ state: "error", output: "NOT RUN: Its time has passed. Set a new one." });
  expect(r.schedules.bulk("resume", [old.id])).toBe(0);
});

test("a schedule with a cron that does not parse is refused before it asks", async () => {
  await using r = rig([{ text: "", calls: [{ tool: "schedule", args: { title: "Ping", instruction: "Check.", cron: "99 * * * *" } }] }, { text: "No." }]);
  const t = r.store.createTask({ model: "fake", mode: "strict" });
  r.send(t.id, "ping me every minute");
  const v = await settled(r.store, t.id);
  expect(v.items.find((i) => i.kind === "tool")).toMatchObject({ state: "error", output: expect.stringMatching(/^NOT RUN: That cron schedule does not parse/) });
  expect(r.store.pendingActions(t.id)).toHaveLength(0);
});

test("a cron given with a first run as well is set as the cron; two repeats are refused", async () => {
  const both = { title: "Weekly", instruction: "Check.", cron: "0 8 * * 1", at: "2026-12-21T08:00:00-06:00" };
  await using r = rig([{ text: "", calls: [{ tool: "schedule", args: both }] }, { text: "Set." }, { text: "", calls: [{ tool: "schedule", args: { ...both, every_minutes: 60 } }] }, { text: "No." }]);
  const t = r.store.createTask({ model: "fake", mode: "strict" });
  r.send(t.id, "every monday");
  await settled(r.store, t.id);
  // A suggested repeat, never started at once as a one-off would be.
  expect(r.schedules.list()).toEqual([expect.objectContaining({ enabled: false, timing: { kind: "cron", expr: "0 8 * * 1" } })]);
  await using two = rig([{ text: "", calls: [{ tool: "schedule", args: { ...both, every_minutes: 60 } }] }, { text: "No." }]);
  const u = two.store.createTask({ model: "fake", mode: "strict" });
  two.send(u.id, "every monday");
  const v = await settled(two.store, u.id);
  expect(v.items.find((i) => i.kind === "tool")).toMatchObject({ state: "error", output: "NOT RUN: Give exactly one of in_minutes, at, every_minutes or cron." });
});

test("a schedule's source must be a web read or a connection tool that only reads, and is refused when it is saved", async () => {
  const f = inbox([]);
  await using r = rig([], { connections: f.port });
  await r.connections.add({ name: "mail", url: "https://mail.example/mcp" });
  const make =
    (tool: string, args: Record<string, unknown> = {}) =>
    () =>
      r.schedules.create({ title: "W", instruction: "", timing: { kind: "every", minutes: 30 }, source: { tool, args } }, { createdBy: "user" });
  expect(make("mcp__mail__send_reply", { id: "1", body: "x" })).toThrow("must be web_fetch");
  expect(make("bash", { command: "ls" })).toThrow("must be web_fetch");
  expect(make("nope")).toThrow("no tool named nope");
  expect(make("agent", { title: "x", prompt: "y" })).toThrow("must be web_fetch");
  expect(make("web_fetch", { url: "https://example.com" })).not.toThrow();
  expect(make("mcp__mail__list_inbox")).not.toThrow();
  expect(() => r.schedules.create({ title: "W", instruction: "x", timing: { kind: "cron", expr: "61 * * * *" } }, { createdBy: "user" })).toThrow("does not parse");
  expect(() => r.schedules.create({ title: "W", instruction: "x", timing: { kind: "every", minutes: 0 } }, { createdBy: "user" })).toThrow("Repeat every 1 to");
});

test("source items: a JSON list gives one item per element by id; a page is one item that changes with its text", () => {
  expect(itemsOf('[{"id":1,"t":"a"},{"t":"b"}]').map((i) => i.id)).toEqual(["id:1", expect.stringMatching(/^h:/)]);
  expect(itemsOf('{"messages":[{"messageId":"x"}],"next":null}').map((i) => i.id)).toEqual(["id:x"]);
  expect(itemsOf("hello")[0]!.id).toBe(itemsOf("hello")[0]!.id);
  expect(itemsOf("hello")[0]!.id).not.toBe(itemsOf("hello!")[0]!.id);
  expect(itemsOf("")).toEqual([]);
  expect(describeTiming({ kind: "cron", expr: "0 8 * * *" }, "UTC")).toBe("Every day at 08:00");
  expect(describeTiming({ kind: "cron", expr: "30 9 * * 1-5" }, "UTC")).toBe("Weekdays at 09:30");
  expect(describeTiming({ kind: "every", minutes: 120 }, "UTC")).toBe("Every 2 hours");
});

test("the user's clock reads as a day, a time and the zone with its offset", () => {
  const at = Date.UTC(2026, 11, 6, 18, 41);
  expect(localTime(at, "America/Chicago")).toBe("Sunday, 6 December 2026 at 12:41 (America/Chicago, UTC-06:00)");
  expect(localTime(at, "Asia/Kolkata")).toBe("Monday, 7 December 2026 at 00:11 (Asia/Kolkata, UTC+05:30)");
  expect(localTime(at, "UTC")).toBe("Sunday, 6 December 2026 at 18:41 (UTC, UTC+00:00)");
});

test("a repeat continues the task that set it unless it asks for new ones, and a rule that denies schedule holds for a one-off", async () => {
  const repeating = { tool: "schedule", args: { title: "Ping", instruction: "Check.", every_minutes: 30 } };
  const summary = { tool: "schedule", args: { title: "Day", instruction: "Summarise my day.", cron: "0 8 * * *", new_task: true } };
  const once = { tool: "schedule", args: { title: "Later", instruction: "Check.", in_minutes: 5 } };
  await using r = rig([{ text: "", calls: [repeating, summary] }, { text: "Asked." }, { text: "", calls: [once] }, { text: "Denied." }]);
  const t = r.store.createTask({ model: "fake", mode: "auto" });
  r.send(t.id, "keep checking");
  await settled(r.store, t.id);
  expect(r.schedules.list().map((w) => [w.title, w.targetTaskId, scheduleState(w)])).toEqual([
    ["Ping", t.id, "suggested"],
    ["Day", null, "suggested"],
  ]);
  r.store.createRule({ tool: "schedule", pattern: null, verdict: "deny" });
  r.send(t.id, "once then");
  await settled(r.store, t.id);
  expect(r.schedules.list()).toHaveLength(2);
});

test("bulk pauses, resumes and deletes only the named schedules that change, in one go, and states follow", async () => {
  await using r = rig([]);
  const make = (title: string, timing: Timing) => r.schedules.create({ title, instruction: "x", timing }, { createdBy: "user" });
  const a = make("A", { kind: "every", minutes: 60 });
  const b = make("B", { kind: "every", minutes: 60 });
  expect(scheduleState(a)).toBe("active");
  expect(r.schedules.bulk("pause", [a.id, b.id, "s_missing"])).toBe(2);
  expect(r.schedules.list().map(scheduleState)).toEqual(["paused", "paused"]);
  expect(r.schedules.bulk("pause", [a.id])).toBe(0);
  expect(r.schedules.bulk("resume", [a.id])).toBe(1);
  expect(scheduleState({ enabled: false, nextAt: null, lastAt: 1, timing: { kind: "once", at: 1 }, createdBy: "user" })).toBe("done");
  expect(scheduleState({ enabled: false, nextAt: null, lastAt: null, timing: { kind: "once", at: 1 }, createdBy: "user" })).toBe("paused");
  expect(scheduleState({ enabled: false, nextAt: null, lastAt: null, timing: { kind: "every", minutes: 60 }, createdBy: "agent" })).toBe("suggested");
  expect(r.schedules.bulk("delete", [a.id, b.id])).toBe(2);
  expect(r.schedules.list()).toEqual([]);
});

test("a noticing pass that fails keeps what it decided and shows in Needs you until one succeeds, and a schedule still running is not run again", async () => {
  const f = inbox([
    { id: "m1", from: "a", subject: "one" },
    { id: "m2", from: "b", subject: "two" },
    { id: "m3", from: "c", subject: "three" },
  ]);
  let failOn: string | null = "three";
  let release = () => {};
  let hold: Promise<void> | null = null;
  await using r = rig(() => ({ text: "" }), {
    connections: f.port,
    object: async (q) => {
      if (hold) await hold;
      if (failOn && q.prompt.includes(failOn)) throw new Error("model gone");
      // As the adapters do, the timeout is rewrapped as a plain error.
      while (q.prompt.includes("slow")) {
        if (q.signal.aborted) throw new Error("The operation timed out.");
        await Bun.sleep(5);
      }
      return { decision: "skip", reason: "" };
    },
  });
  await r.connections.add({ name: "mail", url: "https://mail.example/mcp" });
  const w = r.schedules.create(
    { title: "Inbox", instruction: "", filter: "anything", timing: { kind: "every", minutes: 30 }, source: { tool: "mcp__mail__list_inbox", args: {} } },
    { createdBy: "user" },
  );

  await r.schedules.runNow(w.id);
  expect(r.schedules.get(w.id)).toMatchObject({ lastStatus: "failed" });
  expect(r.schedules.get(w.id)!.lastResult).toContain("after 2 of 3 new");
  const call = await signIn(r);
  const needs = async () => (await (await call("GET", "/needs")).json()).schedules;
  expect(await needs()).toMatchObject([{ id: w.id, title: "Inbox", error: expect.stringContaining("after 2 of 3 new") }]);
  // Only the item left undecided is judged again.
  failOn = null;
  await r.schedules.runNow(w.id);
  expect(await needs()).toEqual([]);
  expect(r.model.objects.map((o) => o.prompt.match(/subject":"(\w+)/)?.[1])).toEqual(["one", "two", "three", "three"]);

  f.mail.push({ id: "m4", from: "d", subject: "four" });
  hold = new Promise((ok) => (release = ok));
  const first = r.schedules.runNow(w.id);
  await Bun.sleep(20);
  await expect(r.schedules.runNow(w.id)).rejects.toThrow("running now");
  release();
  await first;
  expect(r.model.objects).toHaveLength(5);

  // An item that always takes too long is listed unjudged once, so it cannot hold the schedule in place.
  f.mail.push({ id: "m5", from: "e", subject: "slow" });
  r.store.setHome({ noticeSeconds: 0.05 });
  await r.schedules.runNow(w.id);
  await r.schedules.runNow(w.id);
  expect(r.model.objects).toHaveLength(6);
  expect((await updatesOf(call)).map((u) => u.text)).toEqual([expect.stringContaining("Not judged in time")]);

  // A lapsed sign-in says so each time, and does not turn into a missing tool.
  f.port.call = async () => {
    throw new NeedsAuth("Connect it again in Settings, Connections.");
  };
  for (let i = 0; i < 2; i++) {
    await r.schedules.runNow(w.id);
    expect(r.schedules.get(w.id)!.lastResult).toContain("Connect it again");
  }
  expect(r.store.connections()[0]!.status).toBe("needs_auth");
});

test("schedules due together read side by side but judge one item at a time, so a queued item's time starts with its turn", async () => {
  const f = inbox([
    { id: "m1", from: "a", subject: "one" },
    { id: "m2", from: "b", subject: "two" },
  ]);
  let now = 0;
  let most = 0;
  await using r = rig(() => ({ text: "" }), {
    connections: f.port,
    object: async () => {
      most = Math.max(most, ++now);
      await Bun.sleep(10);
      now--;
      return { decision: "skip", reason: "" };
    },
  });
  await r.connections.add({ name: "mail", url: "https://mail.example/mcp" });
  const make = (title: string) =>
    r.schedules.create({ title, instruction: "", filter: "anything", timing: { kind: "every", minutes: 30 }, source: { tool: "mcp__mail__list_inbox", args: {} } }, { createdBy: "user" });
  const [a, b] = [make("A"), make("B")];
  await Promise.all([r.schedules.runNow(a.id), r.schedules.runNow(b.id)]);
  expect(r.model.objects).toHaveLength(4);
  expect(most).toBe(1);
});
