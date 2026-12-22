// Strict mode: every command and write asks, reads run, and an approval runs the stored call exactly once.
import { expect, test } from "bun:test";
import { lastSent, pendingAction, rig, sent, settled, until, view, waiting } from "./helpers.ts";

const bash = (command: string) => ({ tool: "bash", args: { command } });
const runStatus = (r: ReturnType<typeof rig>, taskId: string) => r.store.liveRun(taskId)?.status ?? "none";

test("a command asks first, the run parks holding nothing, and approval runs it once with no model turn", async () => {
  const r = rig([{ text: "", calls: [bash("echo hi")] }, { text: "done" }]);
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "go");
  const v = await waiting(r.store, t.id);
  expect(runStatus(r, t.id)).toBe("parked");
  expect(r.box.execs).toHaveLength(0);
  expect(v.items.find((i) => i.kind === "tool")).toMatchObject({ state: "waiting", gate: { verdict: "ask", by: "mode" } });
  await r.runner.idle();
  expect(r.model.requests).toHaveLength(1);

  const res = await r.api.request(`http://localhost/api/actions/${pendingAction(v)}`, {
    method: "POST",
    headers: { host: "localhost", "content-type": "application/json" },
    body: JSON.stringify({ decision: "approve" }),
  });
  expect(res.status).toBe(401); // no session; the approval route is behind login like every other
  r.runner.decide(pendingAction(v), "approve");
  const done = await settled(r.store, t.id);
  expect(r.box.execs.map((e) => e.command)).toEqual(["echo hi"]);
  expect(done.items.find((i) => i.kind === "tool")).toMatchObject({ state: "ok", decision: "approved", output: "ran: echo hi" });
  expect(done.items.at(-1)).toMatchObject({ kind: "assistant", text: "done" });
  expect(r.model.requests).toHaveLength(2);
  const types = r.store.events(t.id).map((e) => e.type);
  expect(types.indexOf("action.settled")).toBeLessThan(types.indexOf("tool.started"));
  r.close();
});

test("a read runs without asking; a write and an edit ask", async () => {
  const r = rig([
    { text: "", calls: [{ tool: "read", args: { path: "notes.txt" } }] },
    { text: "", calls: [{ tool: "write", args: { path: "notes.txt", content: "a b" } }] },
    { text: "", calls: [{ tool: "edit", args: { path: "notes.txt", old_text: "b", new_text: "c" } }] },
    { text: "ok" },
  ]);
  r.box.files.set("projects/home/placeholder", "");
  const t = r.store.createTask({ model: "fake" });
  r.box.files.set(`projects/home/${t.id}/notes.txt`, "x");
  r.send(t.id, "go");
  let v = await waiting(r.store, t.id);
  expect(v.items.filter((i) => i.kind === "tool").map((i) => i.kind === "tool" && [i.tool, i.state])).toEqual([
    ["read", "ok"],
    ["write", "waiting"],
  ]);
  r.runner.decide(pendingAction(v), "approve");
  v = await until(r.store, t.id, (x) => x.items.filter((i) => i.kind === "tool").length === 3 && x.status === "waiting");
  r.runner.decide(pendingAction(v), "approve");
  await settled(r.store, t.id);
  expect(r.box.files.get(`projects/home/${t.id}/notes.txt`)).toBe("a c");
  const tool = view(r.store, t.id).items.find((i) => i.kind === "tool" && i.tool === "write");
  expect(tool).toMatchObject({ filesChanged: [`projects/home/${t.id}/notes.txt`] });
  r.close();
});

test("a denied call does not run, and the model is told", async () => {
  const r = rig([{ text: "", calls: [bash("rm -rf /")] }, { text: "understood" }]);
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "go");
  const v = await waiting(r.store, t.id);
  r.runner.decide(pendingAction(v), "deny");
  const done = await settled(r.store, t.id);
  expect(r.box.execs).toHaveLength(0);
  expect(done.items.find((i) => i.kind === "tool")).toMatchObject({ state: "error", decision: "denied" });
  expect(lastSent(r.model.requests[1]!)).toMatchObject({ role: "tool", text: expect.stringMatching(/^NOT RUN.*denied/s) });
  r.close();
});

test("approving on two devices at once runs the call once; the second tap hears it was already settled", async () => {
  const r = rig([{ text: "", calls: [bash("echo once >> log")] }, { text: "done" }]);
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "go");
  const id = pendingAction(await waiting(r.store, t.id));
  const [a, b] = [r.runner.decide(id, "approve"), r.runner.decide(id, "approve")];
  expect([a.ok, b.ok]).toEqual([true, false]);
  const c = r.runner.decide(id, "deny");
  expect(c).toMatchObject({ ok: false, action: { state: "approved" } });
  await settled(r.store, t.id);
  expect(r.box.execs).toHaveLength(1);
  expect(r.store.events(t.id).filter((e) => e.type === "action.settled")).toHaveLength(1);
  r.close();
});

test("a pending approval survives a restart and still runs once after it", async () => {
  const first = rig([{ text: "", calls: [bash("echo later")] }]);
  const t = first.store.createTask({ model: "fake" });
  first.send(t.id, "go");
  const id = pendingAction(await waiting(first.store, t.id));
  first.store.close();

  const second = rig([{ text: "after restart" }], { dir: first.dir });
  second.runner.resume();
  expect(view(second.store, t.id).status).toBe("waiting");
  expect(second.store.liveRun(t.id)?.status).toBe("parked");
  second.runner.decide(id, "approve");
  const v = await settled(second.store, t.id);
  expect(second.box.execs.map((e) => e.command)).toEqual(["echo later"]);
  expect(v.items.at(-1)).toMatchObject({ kind: "assistant", text: "after restart" });
  second.close();
});

test("a reply while parked supersedes the pending calls and is answered", async () => {
  const r = rig([{ text: "", calls: [bash("one"), bash("two")] }, { text: "ok, doing that instead" }]);
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "go");
  const id = pendingAction(await waiting(r.store, t.id));
  r.send(t.id, "actually, don't");
  const v = await settled(r.store, t.id);
  expect(r.box.execs).toHaveLength(0);
  expect(r.store.action(id)?.state).toBe("expired");
  expect(v.items.filter((i) => i.kind === "tool").map((i) => i.kind === "tool" && i.output)).toEqual([
    expect.stringContaining("NOT RUN: bash (one) did not run, so nothing changed. Reason: a new message arrived first."),
    expect.stringContaining("NOT RUN: bash (two)"),
  ]);
  // Tool results stay right after their calls, before the new message.
  expect(
    sent(r.model.requests[1]!)
      .slice(-4)
      .map((m) => m.role),
  ).toEqual(["assistant", "tool", "tool", "user"]);
  expect(v.items.at(-1)).toMatchObject({ kind: "assistant", text: "ok, doing that instead" });
  r.close();
});

test("stop while parked ends the run and expires the action", async () => {
  const r = rig([{ text: "", calls: [bash("x")] }]);
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "go");
  const id = pendingAction(await waiting(r.store, t.id));
  r.runner.stop(t.id);
  const v = view(r.store, t.id);
  expect(v.status).toBe("idle");
  expect(r.store.liveRun(t.id)).toBeNull();
  expect(r.store.action(id)?.state).toBe("expired");
  expect(v.items.find((i) => i.kind === "tool")).toMatchObject({ decision: "expired", state: "error" });
  expect(r.runner.decide(id, "approve").ok).toBe(false);
  r.close();
});

test("an unattended run stages instead of asking, and goes on without the call", async () => {
  const r = rig([{ text: "", calls: [bash("x")] }, { text: "staged it" }]);
  const t = r.store.createTask({ model: "fake" });
  const run = r.store.tx(() => {
    r.store.append(t.id, "message.user", { text: "nightly", requestId: "w1" });
    return r.store.queueRun(t.id, "schedule", false);
  });
  r.runner.start(run);
  const v = await settled(r.store, t.id);
  expect(r.box.execs).toHaveLength(0);
  expect(v.items.find((i) => i.kind === "tool")).toMatchObject({ state: "staged", gate: { verdict: "stage", by: "mode" } });
  expect(lastSent(r.model.requests[1]!)).toMatchObject({ role: "tool", text: expect.stringContaining("STAGED: bash (x) has not run") });
  expect(v.items.at(-1)).toMatchObject({ kind: "assistant", text: "staged it" });
  expect(r.store.stagedActions(t.id)).toHaveLength(1);
  r.close();
});
