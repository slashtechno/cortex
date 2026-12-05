// Background jobs: start, promotion, the job tool's cursor, wait and stop, notices told once (even across a restart), and the limits.
import { expect, test } from "bun:test";
import type { TaskEvent } from "@cortex/shared";
import { fakeBox } from "../src/adapters/fake/box.ts";
import { pendingAction, rig, settled, until, view, waiting } from "./helpers.ts";

const notices = (events: TaskEvent[]) => events.flatMap((e) => (e.type === "notice" ? [e.data] : []));
const bash = (args: Record<string, unknown>) => ({ tool: "bash", args });
const jobTool = (args: Record<string, unknown>) => ({ tool: "job", args });

test("bash with background starts a job; its end is told to the task once, which starts a job-triggered run", async () => {
  const r = rig([{ text: "", calls: [bash({ command: "sleep 20; echo done", background: true })] }, { text: "started" }, { text: "it finished" }]);
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "go");
  r.runner.decide(pendingAction(await waiting(r.store, t.id)), "approve");
  let v = await settled(r.store, t.id);
  const item = v.items.find((i) => i.kind === "tool")!;
  expect(item).toMatchObject({ state: "ok", job: { state: "running" } });
  const id = item.kind === "tool" ? item.job!.id : "";
  expect(r.store.job(id)).toMatchObject({ state: "running", taskId: t.id, command: "sleep 20; echo done", logPath: `.cortex/jobs/${id}.log` });
  expect(r.box.boxJobs.get(id)?.owner).toEqual({ projectId: "p_home", taskId: t.id, jobId: id });

  r.box.endJob(id, 0, "done\n");
  await r.jobs.sync();
  await r.jobs.sync();
  v = await until(r.store, t.id, (x) => x.items.at(-1)?.kind === "assistant" && !r.store.liveRun(t.id));
  const told = notices(r.store.events(t.id));
  expect(told).toHaveLength(1);
  expect(told[0]).toMatchObject({ source: "job", ref: id, job: { id, state: "done", exitCode: 0 } });
  expect(told[0]!.text).toContain(`Job ${id} finished with exit code 0`);
  expect(told[0]!.text).toContain("done");
  expect(r.store.job(id)).toMatchObject({ state: "done", notified: true });
  // The line that started the job now shows how it ended.
  expect(v.items.find((i) => i.kind === "tool")).toMatchObject({ job: { id, state: "done", exitCode: 0 } });
  expect(r.store.recentRuns(5).map((x) => x.trigger)).toEqual(["job", "message"]);
  expect(r.model.requests.at(-1)!.messages.at(-1)).toMatchObject({ role: "user", text: expect.stringContaining("[job]") });
  r.close();
});

test("a job that ends while core is down is still told exactly once after restart", async () => {
  const box = fakeBox();
  const first = rig([], { box });
  const t = first.store.createTask({ model: "fake" });
  const { job } = await first.jobs.start(t, { id: "j_restart1", command: "make", cwd: `projects/home/${t.id}` });
  first.store.close();

  box.endJob(job.id, 2, "error: missing target\n");
  const second = rig([{ text: "the build failed" }], { dir: first.dir, box });
  await second.boot();
  await second.boot();
  await second.jobs.sync();
  const v = await settled(second.store, t.id);
  expect(notices(second.store.events(t.id))).toMatchObject([{ source: "job", job: { state: "failed", exitCode: 2 }, text: expect.stringContaining("missing target") }]);
  expect(v.items.at(-1)).toMatchObject({ kind: "assistant", text: "the build failed" });
  second.close();
});

test("a foreground command still running at the promotion time becomes a job and the model is told its id", async () => {
  let finish!: () => void;
  const box = fakeBox((req) => (req.command === "long" ? new Promise((ok) => (finish = () => ok({ output: "all done\n", exitCode: 0 }))) : { output: "x" }));
  const r = rig([{ text: "", calls: [bash({ command: "long" })] }, { text: "it is running" }, { text: "noted" }], { box, promoteAfterMs: 30 });
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "go");
  r.runner.decide(pendingAction(await waiting(r.store, t.id)), "approve");
  const v = await settled(r.store, t.id);
  const item = v.items.find((i) => i.kind === "tool");
  expect(item).toMatchObject({ state: "ok", output: expect.stringContaining("continues as background job j_"), job: { state: "running" } });
  const id = item?.kind === "tool" ? item.job!.id : "";
  expect(box.execs[0]!.id).toBe(id);
  expect(r.store.job(id)?.state).toBe("running");
  finish();
  await Bun.sleep(5);
  await r.jobs.sync();
  await settled(r.store, t.id);
  expect(r.store.job(id)).toMatchObject({ state: "done", exitCode: 0 });
  expect(notices(r.store.events(t.id))[0]!.text).toContain("all done");
  r.close();
});

test("job read continues from the model's cursor; from re-reads; the UI cursor is separate", async () => {
  const r = rig([
    { text: "", calls: [jobTool({ action: "read", id: "j_cursor01" })] },
    { text: "", calls: [jobTool({ action: "read", id: "j_cursor01" })] },
    { text: "", calls: [jobTool({ action: "read", id: "j_cursor01", from: 0 })] },
    { text: "", calls: [jobTool({ action: "list" })] },
    { text: "ok" },
  ]);
  const t = r.store.createTask({ model: "fake" });
  await r.jobs.start(t, { id: "j_cursor01", command: "server", cwd: "x" });
  r.box.boxJobs.get("j_cursor01")!.log = "line 1\n";
  r.jobs.seen("j_cursor01", 3);
  let reads = 0;
  const next = r.model.stream.bind(r.model);
  r.model.stream = (req) => {
    if (++reads === 2) r.box.boxJobs.get("j_cursor01")!.log += "line 2\n";
    return next(req);
  };
  r.send(t.id, "watch it");
  const v = await settled(r.store, t.id);
  const outputs = v.items.flatMap((i) => (i.kind === "tool" ? [i.output ?? ""] : []));
  expect(outputs[0]).toStartWith("line 1\n");
  expect(outputs[1]).toStartWith("line 2\n");
  expect(outputs[1]).toContain("Bytes 7-14 of 14");
  expect(outputs[2]).toStartWith("line 1\nline 2\n");
  expect(outputs[3]).toContain("j_cursor01 is running");
  expect(r.store.job("j_cursor01")).toMatchObject({ modelCursor: 14, uiCursor: 3 });
  r.close();
});

test("wait returns when the job ends, and stop ends it; neither leaves a notice behind", async () => {
  const r = rig([
    { text: "", calls: [jobTool({ action: "wait", id: "j_wait0001", timeout: 5 })] },
    { text: "", calls: [jobTool({ action: "stop", id: "j_stop0001" })] },
    { text: "done" },
  ]);
  const t = r.store.createTask({ model: "fake" });
  await r.jobs.start(t, { id: "j_wait0001", command: "build", cwd: "x" });
  await r.jobs.start(t, { id: "j_stop0001", command: "serve", cwd: "x" });
  r.send(t.id, "go");
  await until(r.store, t.id, (v) => v.items.some((i) => i.kind === "tool" && i.state === "running"));
  r.box.endJob("j_wait0001", 0, "built\n");
  const v = await settled(r.store, t.id);
  const [wait, stop] = v.items.filter((i) => i.kind === "tool");
  expect(wait).toMatchObject({ output: expect.stringContaining("built"), state: "ok" });
  expect(stop).toMatchObject({ state: "ok", output: expect.stringContaining("was stopped") });
  expect(r.store.job("j_stop0001")).toMatchObject({ state: "stopped", notified: true });
  await r.jobs.sync();
  expect(notices(r.store.events(t.id))).toEqual([]);
  r.close();
});

test("a job the user stops is noted in the task without starting a run", async () => {
  const r = rig([]);
  const t = r.store.createTask({ model: "fake" });
  await r.jobs.start(t, { id: "j_user0001", command: "serve", cwd: "x" });
  await r.jobs.stop("j_user0001", "user");
  expect(notices(r.store.events(t.id))).toMatchObject([{ source: "job", text: expect.stringContaining("stopped by the user"), job: { state: "stopped" } }]);
  expect(r.store.liveRun(t.id)).toBeNull();
  expect(r.model.requests).toHaveLength(0);
  r.close();
});

test("past the runs-in-a-row setting, a job's end is noted but starts no run until the user replies", async () => {
  const r = rig([{ text: "one" }, { text: "reply" }, { text: "after reply" }]);
  r.settings.update({ jobRunsInARow: 1 });
  const t = r.store.createTask({ model: "fake" });
  for (const id of ["j_row00001", "j_row00002"]) await r.jobs.start(t, { id, command: id, cwd: "x" });
  r.box.endJob("j_row00001", 0);
  await r.jobs.sync();
  await settled(r.store, t.id);
  r.box.endJob("j_row00002", 0);
  await r.jobs.sync();
  const v = await settled(r.store, t.id);
  expect(r.model.requests).toHaveLength(1);
  expect(v.items.at(-1)).toMatchObject({ kind: "notice", source: "system", text: expect.stringContaining("Reply to continue") });
  r.send(t.id, "carry on");
  await settled(r.store, t.id);
  expect(r.model.requests).toHaveLength(2);
  r.close();
});

test("going past the jobs-per-task setting warns instead of refusing", async () => {
  const r = rig([]);
  r.settings.update({ jobsPerTask: 1 });
  const t = r.store.createTask({ model: "fake" });
  expect((await r.jobs.start(t, { id: "j_lim00001", command: "a", cwd: "x" })).warning).toBeUndefined();
  const second = await r.jobs.start(t, { id: "j_lim00002", command: "b", cwd: "x" });
  expect(second.warning).toContain("2 running jobs, past the limit of 1");
  expect(r.store.job("j_lim00002")?.state).toBe("running");
  r.close();
});

test("a notice that reaches a parked task waits for the decision, and the model sees it after the call's result", async () => {
  const r = rig([{ text: "", calls: [bash({ command: "echo hi" })] }, { text: "both seen" }]);
  const t = r.store.createTask({ model: "fake" });
  await r.jobs.start(t, { id: "j_park0001", command: "x", cwd: "x" });
  r.send(t.id, "go");
  const v = await waiting(r.store, t.id);
  r.box.endJob("j_park0001", 0);
  await r.jobs.sync();
  expect(r.store.liveRun(t.id)?.status).toBe("parked");
  expect(view(r.store, t.id).status).toBe("waiting");
  r.runner.decide(pendingAction(v), "approve");
  await settled(r.store, t.id);
  expect(r.model.requests[1]!.messages.slice(-3).map((m) => m.role)).toEqual(["assistant", "tool", "user"]);
  expect(r.model.requests[1]!.messages.at(-1)!.text).toContain("[job] Job j_park0001 finished");
  r.close();
});

test("listening ports are mapped to the jobs that own them, and to their task when no job row exists", async () => {
  const r = rig([]);
  const t = r.store.createTask({ model: "fake" });
  await r.jobs.start(t, { id: "j_port0001", command: "vite", cwd: "x" });
  r.box.listening = [
    { port: 5173, address: "0.0.0.0", pid: 10, owner: { projectId: "p_home", taskId: t.id, jobId: "j_port0001" } },
    { port: 8000, address: "127.0.0.1", pid: 11, owner: { projectId: "p_home", taskId: t.id, jobId: "j_foreground" } },
    { port: 22, address: "0.0.0.0", pid: 1, owner: null },
  ];
  const a = await r.jobs.activity();
  expect(a.listeners).toEqual([
    { port: 5173, address: "0.0.0.0", pid: 10, taskId: t.id, jobId: "j_port0001" },
    { port: 8000, address: "127.0.0.1", pid: 11, taskId: t.id, jobId: null },
    { port: 22, address: "0.0.0.0", pid: 1, taskId: null, jobId: null },
  ]);
  expect(a.jobs).toMatchObject([{ id: "j_port0001", state: "running", taskId: t.id }]);
  r.close();
});
