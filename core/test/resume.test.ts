// A restart goes on with an unfinished run once; a second core on the same data is refused.
import { expect, test } from "bun:test";
import { join } from "node:path";
import { createStore, DataInUse } from "../src/store/index.ts";
import { asked, cleanup, rig, settled, tempDir } from "./helpers.ts";

test("a run left by an earlier process goes on once, however often it is resumed", async () => {
  const first = rig([{ text: "x", gate: new Promise(() => {}) }]);
  const t = first.store.createTask({ model: "fake" });
  first.send(t.id, "go");
  await asked(first.model, 1);
  first.store.close();

  await using r = rig([{ text: "resumed once" }], { dir: first.dir });
  r.runner.resume();
  r.runner.resume();
  const v = await settled(r.store, t.id);
  expect(r.model.requests).toHaveLength(1);
  expect(v.items.filter((i) => i.kind === "assistant")).toHaveLength(1);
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
