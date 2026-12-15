import { expect, test } from "bun:test";
import { Text } from "../src/adapters/fake/model.ts";
import { asked, pendingAction, rig, sent, settled, texts, until, view, waiting } from "./helpers.ts";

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
  expect(sent(r.model.requests[0]!).map((m) => m.role)).toEqual(["system", "user"]);
  expect(texts(r.model.requests[0]!)[1]).toBe("hi");
  // The time now ends the last message, so the prefix a provider caches holds no clock, and no message of its own asks a small model to answer it.
  expect(r.model.requests[0]!.messages.at(-1)).toMatchObject({ role: "user", text: expect.stringMatching(/\nhi\n\n\[clock\] /) });
  expect(r.model.requests[0]!.messages[0]!.role === "system" && r.model.requests[0]!.messages[0]!.text).not.toMatch(/\byou are\b/i);
  expect(r.model.requests[0]!.tools.map((t) => t.name).sort()).toEqual([
    "agent",
    "bash",
    "browser",
    "edit",
    "forget",
    "job",
    "memory_search",
    "message_task",
    "read",
    "read_task",
    "remember",
    "schedule",
    "search_tasks",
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
  expect(texts(second.model.requests[0]!)).toContain("survive this");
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

test("a model that answers the title in prose, not with the answer tool, leaves the chat's title", async () => {
  const r = rig([{ text: "Hello." }], { object: () => new Text("Test chat.") });
  const t = r.store.createTask({ model: "fake" });
  r.tasks.submit(t.id, { text: "testing", requestId: "req-00001" });
  await settled(r.store, t.id);
  for (let i = 0; i < 100 && !r.model.objects.length; i++) await Bun.sleep(5);
  await Bun.sleep(10);
  expect(r.store.task(t.id)!.title).toBe("testing");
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

test("a chat is titled from its first exchange by the background model's answer tool; a title the user set stays", async () => {
  const r = rig([{ text: "Here are three cheap domains." }, { text: "Done." }], { object: () => ({ title: '"Cheap domain names."' }) });
  const t = r.store.createTask({ model: "fake" });
  r.tasks.submit(t.id, { text: "Find me awesome domains that aren't horribly expensive", requestId: "req-00001" });
  await settled(r.store, t.id);
  for (let i = 0; i < 100 && r.store.task(t.id)!.title !== "Cheap domain names"; i++) await Bun.sleep(5);
  expect(r.store.task(t.id)!.title).toBe("Cheap domain names");
  expect(r.model.objects[0]!.prompt).toContain("Here are three cheap domains.");

  const u = r.store.createTask({ model: "fake" });
  r.store.setTitle(u.id, "Mine");
  r.tasks.submit(u.id, { text: "hi", requestId: "req-00002" });
  await settled(r.store, u.id);
  await Bun.sleep(20);
  expect(r.store.task(u.id)!.title).toBe("Mine");
  expect(r.model.objects).toHaveLength(1);
  r.close();
});
