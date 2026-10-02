// Sleep/resume detection (scheduler/tick.ts's detectResumeGap) and the stale-RUNNING-session
// reconcile it triggers (run/resumeRecovery.ts) — the fix for a proven bug: a laptop sleep
// never restarts `app`'s process, so reconcileOrphanedRuns (boot-only)
// never sees a session left RUNNING across the gap, and its dead socket instead waits out
// [model].timeout_s minutes to hours after wake.
import { expect, test } from "bun:test";

const { detectResumeGap } = await import("../src/scheduler/tick.ts");
const { reconcileStaleRunningSessions } = await import("../src/run/recovery.ts");
const { formatDuration } = await import("../src/lib/duration.ts");
const { createSession, getSession, setStatus } = await import("../src/db/sessions.ts");
const { appendEvent, getSnapshot } = await import("../src/db/events.ts");
const { db } = await import("../src/db/client.ts");
const { buildMessages } = await import("../src/run/messages.ts");
const { retryLaterIfTransientFailure } = await import("../src/scheduler/tick.ts");
const { createApprovedJob, getJob, deleteJob } = await import("../src/scheduler/jobs.ts");

test("detectResumeGap returns null for a healthy tick cadence", () => {
  const intervalMs = 5_000;
  expect(detectResumeGap(1_000_000, 1_000_000 + intervalMs, intervalMs)).toBeNull();
  // A slow tick (GC pause, busy event loop) well under the floor still reads as healthy.
  expect(detectResumeGap(1_000_000, 1_000_000 + 20_000, intervalMs)).toBeNull();
});

test("detectResumeGap reports asleepForMs for a gap far past the interval", () => {
  const intervalMs = 5_000;
  const lastTickAt = 1_000_000;
  const asleepForRealMs = 2 * 60 * 60 * 1000; // 2h asleep
  const now = lastTickAt + intervalMs + asleepForRealMs;
  expect(detectResumeGap(lastTickAt, now, intervalMs)).toBe(asleepForRealMs);
});

test("formatDuration renders hours and minutes, dropping whichever is zero", () => {
  expect(formatDuration(45 * 60_000)).toBe("45m");
  expect(formatDuration(3 * 60 * 60_000)).toBe("3h");
  expect(formatDuration(3 * 60 * 60_000 + 12 * 60_000)).toBe("3h 12m");
});

// DB-level test shortcut for backdating event timestamps, same precedent as scheduler.test.ts's
// `UPDATE jobs SET next_run_at`.
function backdateEvents(sessionId: string, ts: string) {
  db.query("UPDATE events SET ts = ? WHERE session_id = ?").run(ts, sessionId);
}

test("reconcileStaleRunningSessions aborts a RUNNING session whose last event predates the sleep", () => {
  const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4.1-flash" });
  setStatus(session.id, "RUNNING");
  // Backdated AFTER setStatus, not before — setStatus itself appends a status_changed event,
  // so backdating first would leave that fresh event as the newest and the session unflagged.
  const staleTs = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString();
  backdateEvents(session.id, staleTs);

  const asleepForMs = 2 * 60 * 60 * 1000; // 2h — well past the 3h-old last event's staleness
  const { reconciled } = reconcileStaleRunningSessions(asleepForMs);

  expect(reconciled).toContain(session.id);
  expect(getSession(session.id)?.status).toBe("ERROR");
  const events = getSnapshot(session.id);
  expect(events.some((e) => e.payload.type === "session.interrupted" && e.payload.reason.includes("asleep"))).toBe(
    true
  );
  const lastError = events.filter((e) => e.payload.type === "error").at(-1);
  expect(lastError?.payload.type === "error" && lastError.payload.retryable).toBe(true);
});

test("reconcileStaleRunningSessions leaves a RUNNING session with a fresh last event untouched", () => {
  const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4.1-flash" });
  setStatus(session.id, "RUNNING"); // last event is fresh (just appended)

  const { reconciled } = reconcileStaleRunningSessions(60 * 60 * 1000);

  expect(reconciled).not.toContain(session.id);
  expect(getSession(session.id)?.status).toBe("RUNNING");
});

test("reconcileStaleRunningSessions leaves non-RUNNING sessions alone", () => {
  const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4.1-flash" });
  // IDLE by default — never transitioned to RUNNING.
  const { reconciled } = reconcileStaleRunningSessions(60 * 60 * 1000);
  expect(reconciled).not.toContain(session.id);
  expect(getSession(session.id)?.status).toBe("IDLE");
});

test("a recurring job behind a reconciled session gets the same same-day retry as any other transient failure", () => {
  const job = createApprovedJob({ name: "resume-retry-target", cron: "0 8 * * *", goal: "goal" });
  const originalNextRunAt = getJob(job.id)!.nextRunAt!;

  const session = createSession({ provider: "ollama-cloud", model: "deepseek-v4.1-flash", jobId: job.id });
  setStatus(session.id, "RUNNING");
  backdateEvents(session.id, new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString());

  reconcileStaleRunningSessions(2 * 60 * 60 * 1000);
  retryLaterIfTransientFailure(job, session.id);

  expect(new Date(getJob(job.id)!.nextRunAt!).getTime()).toBeLessThan(new Date(originalNextRunAt).getTime());
  expect(getJob(job.id)!.retryPending).toBe(true);

  deleteJob(job.id);
});

test("buildMessages folds a late scheduled run's lateBy into the text the model sees, without changing the stored event", async () => {
  const s = createSession({ provider: "unconfigured-test-provider", model: "test-model" });
  appendEvent(s.id, { type: "user.message", text: "Send the morning briefing", source: "scheduled", lateBy: "7h 12m" });

  const messages = await buildMessages(s.id, "unconfigured-test-provider", "test-model");

  expect(messages.some((m) => typeof m.content === "string" && m.content.includes("7h 12m late"))).toBe(true);
  const stored = getSnapshot(s.id).find((e) => e.payload.type === "user.message");
  expect(stored?.payload.type === "user.message" && stored.payload.text).toBe("Send the morning briefing");
});
