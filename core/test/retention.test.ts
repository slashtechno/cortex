// The one retention tick: it deletes expired devices and unanswered scheduled runs, and empties old Trash.
import { expect, test } from "bun:test";
import { rig } from "./helpers.ts";

test("expired devices and old Trash are removed", async () => {
  const r = rig([]);
  r.store.createDevice({ sessionHash: "h", label: "old", expiresAt: 1 });
  r.box.files.set("projects/home/shared/old.txt", "x");
  await r.box.fs({ op: "trash", cwd: ".", path: "projects/home/shared/old.txt" });
  r.box.trashed[0]!.trashedAt = Date.now() - 31 * 86_400_000;

  expect(await r.lifecycle.retention()).toEqual({ trash: 1 });
  expect(r.store.db.query("SELECT * FROM devices").all()).toEqual([]);
  expect(r.box.trashed).toEqual([]);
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
