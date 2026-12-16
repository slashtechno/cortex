// The one retention tick: it expires pending actions through the gate, deletes expired job rows and devices, and empties old Trash.
import { expect, test } from "bun:test";
import { pendingAction, rig, settled, texts, view, waiting } from "./helpers.ts";

test("an action past its expiry is expired: the call does not run and the run moves on", async () => {
  const r = rig([{ text: "", calls: [{ tool: "bash", args: { command: "rm -rf build" } }] }, { text: "it expired, so nothing ran" }]);
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "clean up");
  const id = pendingAction(await waiting(r.store, t.id));
  r.store.db.run("UPDATE actions SET expires_at = ? WHERE id = ?", [Date.now() + 60_000, id]);
  await r.lifecycle.retention();
  expect(r.store.action(id)?.state).toBe("pending");

  r.store.db.run("UPDATE actions SET expires_at = ? WHERE id = ?", [Date.now() - 1, id]);
  await r.lifecycle.retention();
  const v = await settled(r.store, t.id);
  expect(r.store.action(id)?.state).toBe("expired");
  expect(r.box.execs).toHaveLength(0);
  expect(v.items.find((i) => i.kind === "tool")).toMatchObject({
    state: "error",
    decision: "expired",
    output: expect.stringContaining("NOT RUN: bash (rm -rf build) did not run, so nothing changed"),
  });
  expect(v.items.at(-1)).toMatchObject({ kind: "assistant", text: "it expired, so nothing ran" });
  expect(r.runner.decide(id, "approve").ok).toBe(false);
  r.close();
});

test("finished jobs past their expiry, expired devices and old Trash are removed; running jobs stay", async () => {
  const r = rig([]);
  const t = r.store.createTask({ model: "fake" });
  await r.jobs.start(t, { id: "j_old00001", command: "a", cwd: "x" });
  await r.jobs.start(t, { id: "j_live0001", command: "b", cwd: "x" });
  r.box.endJob("j_old00001", 0);
  await r.jobs.sync();
  r.store.db.run("UPDATE jobs SET expires_at = 1");
  r.store.createDevice({ sessionHash: "h", label: "old", expiresAt: 1 });
  r.box.files.set("projects/home/shared/old.txt", "x");
  await r.box.fs({ op: "trash", cwd: ".", path: "projects/home/shared/old.txt" });
  r.box.trashed[0]!.trashedAt = Date.now() - 31 * 86_400_000;

  expect(await r.lifecycle.retention()).toEqual({ jobs: 1, trash: 1 });
  expect(r.store.job("j_old00001")).toBeNull();
  expect(r.store.job("j_live0001")?.state).toBe("running");
  expect(r.store.db.query("SELECT * FROM devices").all()).toEqual([]);
  expect(r.box.trashed).toEqual([]);
  // The ended job's files go at the next reconcile.
  await r.lifecycle.reconcile();
  expect(r.box.boxJobs.has("j_old00001")).toBe(false);
  expect(r.box.boxJobs.has("j_live0001")).toBe(true);
  // The ended job's notice started a run; it must end before the store closes.
  await r.runner.idle();
  r.close();
});

test("a scheduled run the user never wrote in goes after the kept days; one they answered, a recent one and a chat stay", async () => {
  const r = rig([]);
  const old = Date.now() - 31 * 86_400_000;
  const run = (title: string) => r.store.createTask({ model: "fake", kind: "scheduled", title }).id;
  const [unanswered, answered, recent] = [run("unanswered"), run("answered"), run("recent")];
  const chat = r.store.createTask({ model: "fake" }).id;
  r.store.append(answered, "message.user", { text: "thanks", requestId: "q1" });
  r.store.db.run("UPDATE tasks SET created_at = ? WHERE id != ?", [old, recent]);
  await r.lifecycle.retention();
  expect([unanswered, answered, recent, chat].map((id) => !!r.store.task(id))).toEqual([false, true, true, true]);
  r.close();
});

test("a denied call's result says plainly that it did not run", async () => {
  const r = rig([{ text: "", calls: [{ tool: "write", args: { path: "a.txt", content: "x" } }] }, { text: "ok" }]);
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "go");
  r.runner.decide(pendingAction(await waiting(r.store, t.id)), "deny");
  await settled(r.store, t.id);
  expect(texts(r.model.requests[1]!).at(-1)).toBe(
    "NOT RUN: write (a.txt) did not run, so nothing changed. Reason: the user denied it. Do not retry it; ask what to do instead. Do not say it ran or describe a result.",
  );
  expect(view(r.store, t.id).items.find((i) => i.kind === "tool")).toMatchObject({ decision: "denied" });
  r.close();
});
