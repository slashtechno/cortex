// Child tasks: the agent tool starts one in the same project and folder, and its result reaches the parent as a notice, once.
import { expect, test } from "bun:test";
import type { StreamRequest } from "../src/ports/model.ts";
import { rig, settled, signIn, texts, until, users, recentRuns } from "./helpers.ts";

const isChild = (r: StreamRequest) => texts(r).includes("Count the files.");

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
    recentRuns(r.store)
      .filter((x) => x.taskId === parent.id)
      .map((x) => x.trigger),
  ).toEqual(["child", "message"]);

  // The child cannot start children of its own, and works in its parent's folder.
  const childCtx = r.store.events(child.id).find((e) => e.type === "context.set");
  expect(childCtx?.type === "context.set" && childCtx.data.tools.map((t) => t.name)).not.toContain("agent");

  // The downloaded log holds the child's events too: a parent that waits on a stuck child shows nothing wrong by itself.
  const log = await (await signIn(r))("GET", `/tasks/${parent.id}/log`);
  const lines = (await log.text())
    .trimEnd()
    .split("\n")
    .map((l) => JSON.parse(l) as { task: string; type?: string });
  for (const id of [parent.id, child.id]) expect(lines.filter((l) => l.task === id && l.type)).toHaveLength(r.store.events(id).length);

  // Reporting again (the tick, a restart) tells the parent nothing new.
  r.tasks.reportChildren();
  r.tasks.reportChildren();
  expect(r.store.events(parent.id).filter((e) => e.type === "notice")).toHaveLength(1);

  // Deleting the parent deletes the child.
  await r.lifecycle.delete({ tasks: [parent.id] });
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

test("a parent continues its own child by the id its notice names; the child reports again and read_task lists it", async () => {
  let step = 0;
  const r = rig((req) => {
    const t = texts(req).join("\n");
    if (t.includes("Count the files.")) return { text: t.includes("Now the folders.") ? "2 folders." : "3 files." };
    const named = users(req).find((u) => u.startsWith("[child /t/"));
    const id = named?.slice("[child /t/".length, named.indexOf("]"));
    return (
      [
        { text: "", calls: [{ tool: "agent", args: { title: "Count", prompt: "Count the files." } }] },
        { text: "Started." },
        { text: "", calls: [{ tool: "agent", args: { task: id, prompt: "Now the folders." } }] },
        { text: "Sent." },
        { text: "Done." },
      ][step++] ?? { text: "?" }
    );
  });
  const parent = r.store.createTask({ model: "fake" });
  r.send(parent.id, "go");
  const v = await until(r.store, parent.id, (x) => x.items.filter((i) => i.kind === "notice").length === 2 && !r.store.liveRun(parent.id) && x.items.at(-1)?.kind === "assistant");
  const child = r.store.tasks().find((t) => t.kind === "child")!;
  expect(v.items.filter((i) => i.kind === "notice").map((i) => i.kind === "notice" && i.text)).toEqual([expect.stringContaining("3 files."), expect.stringContaining("2 folders.")]);
  // Each call's line ends with its own run.
  expect(v.items.filter((i) => i.kind === "tool").map((i) => i.kind === "tool" && i.child?.state)).toEqual(["done", "done"]);
  expect(r.search.read(parent.id)?.children).toEqual([{ id: child.id, title: "Count", status: "done" }]);

  // Only the parent reaches it, and never another task's child.
  const other = r.store.createTask({ model: "fake" });
  expect(r.tasks.continueChild(other, child.id, "x", "c9")).toEqual({ ok: false, output: `NOT SENT: ${child.id} is not a child task of this one.` });
  expect(r.tasks.message(parent, child.id, "x").ok).toBe(false);
  r.close();
});

test("stopping a task stops its children, and a stopped child's report does not start the parent", async () => {
  // In Strict the child's command asks, so it parks waiting for the user.
  const r = rig((req) => (texts(req).join("\n").includes("Tidy up.") ? { text: "", calls: [{ tool: "bash", args: { command: "rm -rf build" } }] } : { text: "?" }));
  const parent = r.store.createTask({ model: "fake", mode: "strict" });
  r.store.append(parent.id, "message.user", { text: "x", requestId: "r1" });
  const child = r.tasks.spawnChild(parent, { title: "Tidy", prompt: "Tidy up." });
  await until(r.store, child.id, () => r.store.liveRun(child.id)?.status === "parked");

  r.runner.stop(parent.id);
  await r.runner.idle();
  expect(r.store.liveRun(child.id)).toBeNull();
  // The stop itself reports, with no wait for the next tick.
  const notices = r.store.events(parent.id).filter((e) => e.type === "notice");
  expect(notices).toMatchObject([{ data: { source: "child", child: { id: child.id, state: "stopped" } } }]);
  expect(r.store.liveRun(parent.id)).toBeNull();
  r.close();
});
