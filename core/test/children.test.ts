// Child tasks: the agent tool starts one in the same project and folder, and its result reaches the parent as a notice, once.
import { expect, test } from "bun:test";
import type { StreamRequest } from "../src/ports/model.ts";
import { rig, settled, until } from "./helpers.ts";

const isChild = (r: StreamRequest) => r.messages.some((m) => m.role === "user" && m.text === "Count the files.");

test("a child task runs on its own and its final reply reaches the parent", async () => {
  let parentSteps = 0;
  const r = rig((req) => {
    if (isChild(req)) return { text: "There are 3 files." };
    return (
      [{ text: "", calls: [{ tool: "agent", args: { title: "Count files", prompt: "Count the files." } }] }, { text: "Started it." }, { text: "The child found 3 files." }][parentSteps++] ?? {
        text: "?",
      }
    );
  });
  const p = r.store.createProject({ slug: "work", name: "Work" });
  const parent = r.store.createTask({ model: "fake", projectId: p.id });
  r.send(parent.id, "go");
  const v = await until(r.store, parent.id, (x) => x.items.some((i) => i.kind === "notice") && !r.store.liveRun(parent.id) && x.items.at(-1)?.kind === "assistant");

  const child = r.store.tasks().find((t) => t.kind === "child")!;
  expect(child).toMatchObject({ parentId: parent.id, projectId: p.id, title: "Count files" });
  expect(v.items.find((i) => i.kind === "tool")).toMatchObject({ tool: "agent", child: { id: child.id, state: "done" } });
  expect(v.items.find((i) => i.kind === "notice")).toMatchObject({ source: "child", ref: child.id, text: expect.stringContaining("There are 3 files.") });
  expect(v.items.at(-1)).toMatchObject({ kind: "assistant", text: "The child found 3 files." });
  expect(
    r.store
      .recentRuns(10)
      .filter((x) => x.taskId === parent.id)
      .map((x) => x.trigger),
  ).toEqual(["child", "message"]);

  // The child cannot start children of its own, and works in its parent's folder.
  const childCtx = r.store.events(child.id).find((e) => e.type === "context.set");
  expect(childCtx?.type === "context.set" && childCtx.data.tools.map((t) => t.name)).not.toContain("agent");

  // Reporting again (the tick, a restart) tells the parent nothing new.
  r.tasks.reportChildren();
  r.tasks.reportChildren();
  expect(r.store.events(parent.id).filter((e) => e.type === "notice")).toHaveLength(1);

  // Deleting the parent deletes the child.
  await r.lifecycle.deleteTask(parent.id);
  expect(r.store.task(child.id)).toBeNull();
  r.close();
});

test("a child's result that was not delivered before a restart is delivered after it", async () => {
  const first = rig([{ text: "child answer" }]);
  const parent = first.store.createTask({ model: "fake" });
  first.store.append(parent.id, "message.user", { text: "x", requestId: "r1" });
  // Spawned directly, so the fast path after its run is the only report; drop it by closing before it lands.
  const child = first.tasks.spawnChild(parent, { title: "c", prompt: "do it" });
  await settled(first.store, child.id);
  // The report lands after the loop's last event; wait for it, so the deletes below drop it and nothing writes after close.
  await first.runner.idle();
  first.store.db.run("DELETE FROM events WHERE task_id = ? AND type = 'notice'", [parent.id]);
  first.store.db.run("DELETE FROM request_ids WHERE task_id = ? AND request_id LIKE 'child:%'", [parent.id]);
  first.store.db.run("DELETE FROM runs WHERE task_id = ?", [parent.id]);
  first.store.close();

  const second = rig([{ text: "parent saw it" }], { dir: first.dir });
  await second.boot();
  const v = await settled(second.store, parent.id);
  expect(v.items.filter((i) => i.kind === "notice")).toMatchObject([{ source: "child", text: expect.stringContaining("child answer") }]);
  second.close();
});
