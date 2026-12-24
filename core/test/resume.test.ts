// Two resumers: of two takeovers racing for one orphaned run, one wins; a second core on the same data is refused.
import { expect, test } from "bun:test";
import { join } from "node:path";
import { createStore, DataInUse } from "../src/store/index.ts";
import { asked, cleanup, rig, settled, tempDir } from "./helpers.ts";

test("two resumers racing for the same orphan: exactly one claims it", async () => {
  const first = rig([{ text: "x", gate: new Promise(() => {}) }]);
  const t = first.store.createTask({ model: "fake" });
  first.send(t.id, "go");
  await asked(first.model, 1);
  const orphan = first.store.liveRun(t.id)!;
  first.store.close();

  await using r = rig([{ text: "resumed once" }], { dir: first.dir });
  const seen = r.store.orphans("boot-a");
  const alsoSeen = r.store.orphans("boot-b");
  expect(seen.map((x) => x.id)).toEqual([orphan.id]);
  expect(alsoSeen.map((x) => x.id)).toEqual([orphan.id]);
  const wins = [r.store.takeOver(orphan.id, seen[0]!.owner, "boot-a"), r.store.takeOver(orphan.id, alsoSeen[0]!.owner, "boot-b")];
  expect(wins).toEqual([true, false]);
  expect(r.store.run(orphan.id)?.owner).toBe("boot-a");

  // And through the runner: resuming twice drives the run once.
  r.store.db.run("UPDATE runs SET owner = 'dead' WHERE id = ?", [orphan.id]);
  r.runner.resume();
  r.runner.resume();
  const v = await settled(r.store, t.id);
  expect(r.model.requests).toHaveLength(1);
  expect(v.items.filter((i) => i.kind === "assistant")).toHaveLength(1);
  await r.close();
  cleanup(first.dir);
});

test("a second core cannot open data another core holds", () => {
  const dir = tempDir();
  const a = createStore(join(dir, "cortex.db"));
  expect(() => createStore(join(dir, "cortex.db"))).toThrow(DataInUse);
  a.close();
  const b = createStore(join(dir, "cortex.db"));
  b.close();
  cleanup(dir);
});
