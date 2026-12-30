// The one retention tick: it deletes expired devices and empties old Trash.
import { expect, test } from "bun:test";
import { rig } from "./helpers.ts";

test("expired devices and old Trash are removed", async () => {
  await using r = rig([]);
  r.store.createDevice({ sessionHash: "h", label: "old", expiresAt: 1 });
  r.box.files.set("projects/home/shared/old.txt", "x");
  await r.box.fs({ op: "trash", cwd: ".", path: "projects/home/shared/old.txt" });
  r.box.trashed[0]!.trashedAt = Date.now() - 31 * 86_400_000;

  expect(await r.lifecycle.retention()).toEqual({ trash: 1 });
  expect(r.store.db.query("SELECT * FROM devices").all()).toEqual([]);
  expect(r.box.trashed).toEqual([]);
});
