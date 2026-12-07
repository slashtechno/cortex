import { expect, test } from "bun:test";
import { asked, pendingAction, rig, settled, until, view, waiting } from "./helpers.ts";

test("a message gets one reply, and a resent request id is ignored", async () => {
  const r = rig([{ text: "hello there" }]);
  const t = r.store.createTask({ model: "fake" });
  r.tasks.submit(t.id, { text: "hi", requestId: "req-00001" });
  r.tasks.submit(t.id, { text: "hi", requestId: "req-00001" });
  const v = await settled(r.store, t.id);
  expect(v.items).toMatchObject([
    { kind: "user", text: "hi" },
    { kind: "assistant", text: "hello there" },
  ]);
  expect(r.model.requests[0]!.messages.map((m) => m.role)).toEqual(["system", "user"]);
  expect(r.model.requests[0]!.messages[1]).toMatchObject({ text: "hi" });
  expect(r.model.requests[0]!.messages[0]!.role === "system" && r.model.requests[0]!.messages[0]!.text).not.toMatch(/\byou are\b/i);
  expect(r.model.requests[0]!.tools.map((t) => t.name).sort()).toEqual([
    "agent",
    "bash",
    "browser",
    "edit",
    "forget",
    "job",
    "memory_search",
    "read",
    "remember",
    "schedule",
    "search_chats",
    "skill_write",
    "web_fetch",
    "web_search",
    "write",
  ]);
  r.close();
});

test("a message sent mid-run is answered before the run ends", async () => {
  let release!: () => void;
  const r = rig([{ text: "first answer", gate: new Promise((ok) => (release = ok)) }, { text: "second answer" }]);
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "one");
  await asked(r.model, 1);
  r.send(t.id, "two");
  release();
  const v = await settled(r.store, t.id);
  expect(v.items.map((i) => (i.kind === "user" || i.kind === "assistant" ? i.text : i.kind))).toEqual(["one", "two", "first answer", "second answer"]);
  expect(r.model.requests).toHaveLength(2);
  r.close();
});

test("stop ends the run with a visible notice", async () => {
  const r = rig([{ text: "never finishes", gate: new Promise(() => {}) }]);
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "go");
  await asked(r.model, 1);
  r.runner.stop(t.id);
  const v = await settled(r.store, t.id);
  expect(v.status).toBe("idle");
  expect(v.items.at(-1)).toMatchObject({ kind: "notice", text: "Stopped." });
  r.close();
});

test("stop during a command kills it and closes the call", async () => {
  const r = rig([{ text: "", calls: [{ tool: "read", args: { path: "x" } }] }], {});
  r.box.fs = (async (_req: unknown, signal?: AbortSignal) => new Promise((_, no) => signal?.addEventListener("abort", () => no(new Error("aborted"))))) as typeof r.box.fs;
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "go");
  await until(r.store, t.id, (v) => v.items.some((i) => i.kind === "tool" && i.state === "running"));
  r.runner.stop(t.id);
  const v = await settled(r.store, t.id);
  expect(v.items.find((i) => i.kind === "tool")).toMatchObject({ state: "error", output: "Stopped." });
  expect(v.items.at(-1)).toMatchObject({ kind: "notice", text: "Stopped." });
  r.close();
});

test("a run cut off by a crash is resumed by the next process and completes", async () => {
  const first = rig([{ text: "lost", gate: new Promise(() => {}) }]);
  const t = first.store.createTask({ model: "fake" });
  first.send(t.id, "survive this");
  await asked(first.model, 1);
  first.store.close(); // the process dies; its run is still marked running

  const second = rig([{ text: "answered after restart" }], { dir: first.dir });
  second.runner.resume();
  const v = await settled(second.store, t.id);
  expect(second.model.requests[0]!.messages.some((m) => m.role === "user" && m.text === "survive this")).toBe(true);
  expect(v.items).toMatchObject([
    { kind: "user", text: "survive this" },
    { kind: "assistant", text: "answered after restart" },
  ]);
  expect(v.status).toBe("idle");
  second.close();
});

test("deleting a task during a run removes every row it owned", async () => {
  const r = rig([{ text: "x", gate: new Promise(() => {}) }]);
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "go");
  await asked(r.model, 1);
  await r.lifecycle.deleteTask(t.id);
  for (const table of ["tasks", "runs", "events", "request_ids", "actions"])
    expect(r.store.db.query<{ n: number }, []>(`SELECT count(*) AS n FROM ${table}${table === "tasks" ? " WHERE kind != 'home'" : ""}`).get()!.n).toBe(0);
  expect(view(r.store, t.id).items).toEqual([]);
  r.close();
});

test("stop keeps the output a command printed before it was stopped", async () => {
  const r = rig([{ text: "", calls: [{ tool: "bash", args: { command: "long" } }] }]);
  r.box.exec = (async (_req, { signal, onOutput }) => {
    onOutput?.("tick 1\n");
    return new Promise((_, no) => signal.addEventListener("abort", () => no(new Error("aborted"))));
  }) as typeof r.box.exec;
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "go");
  r.runner.decide(pendingAction(await waiting(r.store, t.id)), "approve");
  await until(r.store, t.id, (v) => v.items.some((i) => i.kind === "tool" && i.state === "running"));
  r.runner.stop(t.id);
  const v = await settled(r.store, t.id);
  expect(v.items.find((i) => i.kind === "tool")).toMatchObject({ state: "error", output: "tick 1\n[Stopped]" });
  r.close();
});
