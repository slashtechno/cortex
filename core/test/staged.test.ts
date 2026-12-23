// Staged calls: Apply runs the stored call once, Discard and expiry close it, and an apply cut off by a restart says it may have run.
import { expect, test } from "bun:test";
import type { TaskEvent } from "@cortex/shared";
import { rig, settled, signIn, texts, view } from "./helpers.ts";

const bash = (command: string) => ({ tool: "bash", args: { command } });

async function stagedTask(r: ReturnType<typeof rig>, commands: string[]) {
  const t = r.store.createTask({ model: "fake" });
  const run = r.store.tx(() => {
    r.store.append(t.id, "message.user", { text: "nightly", requestId: "w1" });
    return r.store.queueRun(t.id, "schedule", false);
  });
  r.runner.start(run);
  await settled(r.store, t.id);
  expect(r.store.stagedActions(t.id).map((a) => a.args.command)).toEqual(commands);
  return t;
}

test("approving several runs only the confirmed calls, oldest first, claiming each in turn; denying drops them; a call not listed waits", async () => {
  const r = rig([{ text: "", calls: [bash("touch a"), bash("touch b"), bash("touch c")] }, { text: "staged" }]);
  const call = await signIn(r);
  const t = await stagedTask(r, ["touch a", "touch b", "touch c"]);
  const [a, b, c] = r.store.stagedActions(t.id);
  const asked = r.store.createAction({ taskId: t.id, runId: a!.runId!, callId: "asked", tool: "bash", args: { command: "rm x" }, seq: 99, reason: "Strict" });

  // Claimed as reached: the later one is still staged while the first applies, so a restart then leaves it staged.
  const run = r.runner.decideAll([c!.id, a!.id], []);
  // A second tap queues behind the first, so c is not claimed before a's result is in.
  const tap = r.runner.decideAll([a!.id, c!.id], []);
  expect([run.count, tap.count]).toEqual([2, 2]);
  expect(r.store.action(c!.id)?.state).toBe("pending");
  await Promise.all([run.done, tap.done]);
  expect(r.box.execs.map((e) => e.command)).toEqual(["touch a", "touch c"]);
  const order = r.store.events(t.id).flatMap((e) => (e.type === "action.applied" || e.type === "action.settled" ? [`${e.type} ${e.data.actionId}`] : []));
  expect(order).toEqual([`action.settled ${a!.id}`, `action.applied ${a!.id}`, `action.settled ${c!.id}`, `action.applied ${c!.id}`]);

  // A repeat or an unknown id does nothing.
  const again = await call("POST", "/actions", { approve: [a!.id, c!.id, "nope"] });
  expect([again.status, await again.json()]).toEqual([202, { count: 0 }]);
  expect(r.store.action(asked)?.state).toBe("pending");
  expect((await call("POST", "/actions", { approve: [] })).status).toBe(400);
  expect((await call("POST", "/actions", {})).status).toBe(400);

  expect(await (await call("POST", "/actions", { deny: [b!.id] })).json()).toEqual({ count: 1 });
  expect(r.store.stagedActions()).toHaveLength(0);
  expect(r.store.action(asked)?.state).toBe("pending");
  expect(r.box.execs).toHaveLength(2);
  expect(view(r.store, t.id).items.flatMap((i) => (i.kind === "tool" ? [i.decision] : []))).toEqual(["approved", "denied", "approved"]);
  r.close();
});

test("approving a staged call runs it once, with no model turn, and the next turn reads its result", async () => {
  const r = rig([{ text: "", calls: [bash("touch a"), bash("touch b")] }, { text: "staged both" }, { text: "seen" }]);
  const call = await signIn(r);
  const t = await stagedTask(r, ["touch a", "touch b"]);
  expect(r.box.execs).toHaveLength(0);
  const [a, b] = r.store.stagedActions(t.id);

  expect(r.store.stagedActions().map((s) => [s.tool, s.taskId])).toEqual([
    ["bash", t.id],
    ["bash", t.id],
  ]);
  const applied = r.runner.decide(a!.id, "approve");
  expect(applied.ok).toBe(true);
  expect(r.runner.decide(a!.id, "approve").ok).toBe(false);
  await applied.done;
  expect(r.box.execs.map((e) => e.command)).toEqual(["touch a"]);
  expect((await call("POST", `/actions/${a!.id}`, { decision: "approve" })).status).toBe(409);

  expect((await call("POST", `/actions/${b!.id}`, { decision: "deny" })).status).toBe(202);
  expect(r.box.execs).toHaveLength(1);
  expect(r.store.stagedActions()).toHaveLength(0);
  expect(r.model.requests).toHaveLength(2);

  const tools = view(r.store, t.id).items.filter((i) => i.kind === "tool");
  expect(tools[0]).toMatchObject({ state: "ok", decision: "approved" });
  expect(tools[1]).toMatchObject({ state: "staged", decision: "denied" });

  r.send(t.id, "what happened?");
  await settled(r.store, t.id);
  expect(texts(r.model.requests[2]!).some((x) => x.startsWith("[system] The user applied the staged bash; it ran."))).toBe(true);
  expect(texts(r.model.requests[2]!).some((x) => x.includes("staged bash was discarded by the user"))).toBe(true);
  r.close();
});

test("a staged call keeps waiting over days and a restart, and an apply the restart cut off says it may have run", async () => {
  let now = Date.now();
  const r = rig([{ text: "", calls: [bash("touch a"), bash("touch b")] }, { text: "staged" }], { now: () => now });
  const t = await stagedTask(r, ["touch a", "touch b"]);
  const [a, b] = r.store.stagedActions(t.id);
  // An approved apply that never recorded its result, as after a crash.
  r.store.claimAction(a!.id, "approved");
  now += 25 * 60 * 60_000;
  await r.lifecycle.retention();
  r.runner.resume();
  expect(r.store.action(b!.id)?.state).toBe("pending");
  const applied = r.store.events(t.id).filter((e): e is Extract<TaskEvent, { type: "action.applied" }> => e.type === "action.applied");
  expect(applied).toEqual([expect.objectContaining({ data: expect.objectContaining({ actionId: a!.id, ok: false, maybeRan: true }) })]);
  expect(r.store.unfinishedApplies()).toHaveLength(0);
  expect(r.box.execs).toHaveLength(0);
  r.close();
});

test("a background command approved after its run keeps its job, so its line offers its log and Stop", async () => {
  const r = rig([{ text: "", calls: [{ tool: "bash", args: { command: "bun build", background: true } }] }, { text: "staged" }]);
  const t = await stagedTask(r, ["bun build"]);
  await r.runner.decideAll([r.store.stagedActions(t.id)[0]!.id], []).done;
  const item = view(r.store, t.id).items.find((i) => i.kind === "tool");
  expect(item).toMatchObject({ state: "ok", job: { id: r.jobs.commands()[0]!.id, state: "running" } });
  r.close();
});
