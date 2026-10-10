// The scheduler on the runtime port: due jobs become unattended chats, heartbeats are tick-keyed submissions,
// and failures are counted the same way for both.
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import * as notifications from "../../src/notifications/notify.ts";
import { installFakes, type FakeRuntime } from "../helpers/fakeRuntime.ts";
import { makeSession, setStatus, trackJob } from "../helpers/fixtures.ts";

const { createApprovedJob, getJob } = await import("../../src/scheduler/jobs.ts");
const { runDueJobs, recordJobOutcome, MAX_CONSECUTIVE_FAILURES } = await import("../../src/scheduler/tick.ts");
const { fireOneHeartbeat, recordHeartbeatOutcome } = await import("../../src/scheduler/heartbeat.ts");
const { setHeartbeat } = await import("../../src/db/heartbeat.ts");
const { listSessions, getSession } = await import("../../src/db/sessions.ts");
const { db } = await import("../../src/db/client.ts");

let runtime: FakeRuntime;
const notify = spyOn(notifications, "notify").mockImplementation(async () => {});

beforeEach(() => {
  ({ runtime } = installFakes());
  notify.mockClear();
});
afterEach(() => {
  db.exec("DELETE FROM jobs WHERE name LIKE 'sched-test-%'");
});

const dueJob = (over: Partial<Parameters<typeof createApprovedJob>[0]> = {}) => {
  const job = trackJob(createApprovedJob({ name: `sched-test-${crypto.randomUUID().slice(0, 6)}`, cron: "0 3 * * *", goal: "sort the inbox", ...over }));
  db.query("UPDATE jobs SET next_run_at = ? WHERE id = ?").run(new Date(Date.now() - 1000).toISOString(), job.id);
  return getJob(job.id)!;
};

test("a due job starts an unattended chat with its goal and keeps its mode", async () => {
  const job = dueJob({ mode: "auto" });
  const ran = await runDueJobs(0);
  expect(ran).toEqual([job.id]);
  const chat = listSessions().find((s) => s.jobId === job.id)!;
  expect(chat).toMatchObject({ trigger: "scheduled", mode: "auto", title: job.name });
  const sent = runtime.submitted.at(-1)!;
  expect(sent.input.text).toBe("[scheduled] sort the inbox");
  expect(sent.input.whenBusy).toBe("reject");
  expect(getJob(job.id)!.nextRunAt! > new Date().toISOString()).toBe(true);
});

test("a run-once job deletes itself before it runs", async () => {
  const job = dueJob({ runOnce: true });
  await runDueJobs(0);
  expect(getJob(job.id)).toBeNull();
  expect(runtime.submitted.length).toBe(1);
});

test("the tools a job allows are passed to the runtime", async () => {
  dueJob({ allowedTools: ["bash", "read"] });
  await runDueJobs(0);
  expect(runtime.created.at(-1)!.allowedTools).toEqual(["bash", "read"]);
});

test("overlapping ticks start a job once", async () => {
  const job = dueJob();
  await Promise.all([runDueJobs(0), runDueJobs(0)]);
  expect(listSessions().filter((s) => s.jobId === job.id).length).toBe(1);
});

test("a finished run resets the failure count and a stopped one counts for nothing", () => {
  const job = dueJob();
  db.query("UPDATE jobs SET consecutive_failures = 3 WHERE id = ?").run(job.id);
  recordJobOutcome(job, "s", { kind: "stopped" });
  expect(getJob(job.id)!.consecutiveFailures).toBe(3);
  recordJobOutcome(job, "s", { kind: "finished" });
  expect(getJob(job.id)!.consecutiveFailures).toBe(0);
});

test("a retryable failure pulls the next run in; a permanent one tells the user", () => {
  const job = dueJob();
  db.query("UPDATE jobs SET next_run_at = ? WHERE id = ?").run(new Date(Date.now() + 6 * 3600_000).toISOString(), job.id);
  recordJobOutcome(getJob(job.id)!, "s", { kind: "failed", message: "timeout", retryable: true });
  expect(getJob(job.id)!.retryPending).toBe(true);
  expect(notify).not.toHaveBeenCalled();
  recordJobOutcome(getJob(job.id)!, "s", { kind: "failed", message: "401 unauthorized", retryable: false });
  expect(notify).toHaveBeenCalledTimes(1);
});

test(`${MAX_CONSECUTIVE_FAILURES} failures in a row deactivate the job and notify`, () => {
  const job = dueJob();
  db.query("UPDATE jobs SET consecutive_failures = ? WHERE id = ?").run(MAX_CONSECUTIVE_FAILURES - 1, job.id);
  recordJobOutcome(getJob(job.id)!, "s", { kind: "failed", message: "boom", retryable: true });
  expect(getJob(job.id)!.status).toBe("deactivated");
  expect(notify.mock.calls[0]![0].title).toBe("Scheduled task deactivated");
});

test("a heartbeat sends one tick-keyed message, and the same tick sends nothing twice", async () => {
  const chat = makeSession();
  const tick = new Date("2026-10-09T10:00:00Z");
  await fireOneHeartbeat(chat.id, tick);
  await fireOneHeartbeat(chat.id, tick);
  expect(runtime.submitted.length).toBe(1);
  expect(runtime.submitted[0]!.input.text.startsWith("[heartbeat] ")).toBe(true);
  expect(runtime.submitted[0]!.input.requestId).toBe(`heartbeat:${chat.id}:${tick.toISOString()}`);
});

test("a heartbeat run is unattended until it ends, and a message from the user makes the chat attended again", async () => {
  const { isUnattended, markUnattended } = await import("../../src/sessions/unattended.ts");
  const { sendMessage } = await import("../../src/sessions/service.ts");
  const chat = makeSession();
  let during = false;
  const submit = runtime.submit.bind(runtime);
  runtime.submit = async (id, input) => {
    during = isUnattended(chat.id);
    return submit(id, input);
  };
  await fireOneHeartbeat(chat.id, new Date());
  expect(during).toBe(true);
  expect(isUnattended(chat.id)).toBe(false);

  markUnattended(chat.id);
  await sendMessage(chat.id, { text: "hello", requestId: "user-1" });
  expect(isUnattended(chat.id)).toBe(false);
});

test("a heartbeat does not interrupt a working or waiting chat", async () => {
  const chat = makeSession();
  setStatus(chat.id, "WAITING_FOR_CONFIRMATION");
  await fireOneHeartbeat(chat.id);
  expect(runtime.submitted.length).toBe(0);
});

test("a heartbeat that finds the chat busy just waits for the next tick", async () => {
  const chat = makeSession();
  runtime.statusOf.set(`conv-${chat.id}`, "RUNNING");
  await fireOneHeartbeat(chat.id, new Date());
  expect(runtime.submitted.length).toBe(0);
});

test("heartbeat failures are counted and the tenth turns it off", () => {
  const chat = makeSession();
  setHeartbeat(chat.id, { enabled: true, intervalMinutes: 5 });
  for (let i = 0; i < MAX_CONSECUTIVE_FAILURES; i++) recordHeartbeatOutcome(chat.id, { kind: "failed", message: "x", retryable: true });
  expect(getSession(chat.id)!.heartbeatEnabled).toBe(false);
  expect(notify).toHaveBeenCalledTimes(1);
});
