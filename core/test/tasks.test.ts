import { expect, test } from "bun:test";
import { Text } from "../src/adapters/fake/model.ts";
import { asked, pendingAction, rig, sent, settled, texts, until, view, waiting } from "./helpers.ts";

test("a message gets one reply, and a resent request id is ignored", async () => {
  await using r = rig([{ text: "hello there" }]);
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
});

test("a message sent mid-run is answered before the run ends", async () => {
  let release!: () => void;
  await using r = rig([{ text: "first answer", gate: new Promise((ok) => (release = ok)) }, { text: "second answer" }]);
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "one");
  await asked(r.model, 1);
  r.send(t.id, "two");
  release();
  const v = await settled(r.store, t.id);
  expect(v.items.map((i) => (i.kind === "user" || i.kind === "assistant" ? i.text : i.kind))).toEqual(["one", "two", "first answer", "second answer"]);
  expect(r.model.requests).toHaveLength(2);
});

test("stop ends the run with a visible notice and keeps the text already shown, as does a dropped connection, and the next step reads it", async () => {
  await using r = rig([{ text: "never finishes", gate: new Promise(() => {}) }, { text: "half an answer", dropped: true }, { text: "ok" }]);
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "go");
  await asked(r.model, 1);
  r.runner.stop(t.id);
  const v = await settled(r.store, t.id);
  expect(v.status).toBe("idle");
  expect(v.items.slice(-2)).toMatchObject([
    { kind: "assistant", text: "never " },
    { kind: "notice", text: "Stopped." },
  ]);
  r.send(t.id, "again");
  expect((await settled(r.store, t.id)).items.findLast((i) => i.kind === "assistant")).toMatchObject({ text: "half an answer" });
  r.send(t.id, "go on");
  await settled(r.store, t.id);
  expect(texts(r.model.requests.at(-1)!)).toEqual(expect.arrayContaining(["never ", "half an answer"]));
});

test("stop during a command kills it and closes the call", async () => {
  await using r = rig([{ text: "Reading it.", calls: [{ tool: "read", args: { path: "x" } }] }], {});
  r.box.fs = (async (_req: unknown, signal?: AbortSignal) => new Promise((_, no) => signal?.addEventListener("abort", () => no(new Error("aborted"))))) as typeof r.box.fs;
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "go");
  await until(r.store, t.id, (v) => v.items.some((i) => i.kind === "tool" && i.state === "running"));
  r.runner.stop(t.id);
  const v = await settled(r.store, t.id);
  expect(v.items.find((i) => i.kind === "tool")).toMatchObject({ state: "error", output: "Stopped." });
  // What it said before the call is there once.
  expect(v.items.filter((i) => i.kind === "assistant")).toHaveLength(1);
  expect(v.items.at(-1)).toMatchObject({ kind: "notice", text: "Stopped." });
});

test("a run cut off by a crash is resumed by the next process and completes", async () => {
  const first = rig([{ text: "lost", gate: new Promise(() => {}) }]);
  const t = first.store.createTask({ model: "fake" });
  first.send(t.id, "survive this");
  await asked(first.model, 1);
  first.store.close(); // the process dies; its run is still marked running

  await using second = rig([{ text: "answered after restart" }], { dir: first.dir });
  second.runner.resume();
  const v = await settled(second.store, t.id);
  expect(texts(second.model.requests[0]!)).toContain("survive this");
  expect(v.items).toMatchObject([
    { kind: "user", text: "survive this" },
    { kind: "assistant", text: "answered after restart" },
  ]);
  expect(v.status).toBe("idle");
});

test("deleting a task during a run removes every row it owned", async () => {
  await using r = rig([{ text: "x", gate: new Promise(() => {}) }]);
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "go");
  await asked(r.model, 1);
  await r.lifecycle.delete({ tasks: [t.id] });
  for (const table of ["tasks", "runs", "events", "request_ids", "actions"]) expect(r.store.db.query<{ n: number }, []>(`SELECT count(*) AS n FROM ${table}`).get()!.n).toBe(0);
  expect(view(r.store, t.id).items).toEqual([]);
});

test("a model that answers the title in prose, not with the answer tool, leaves the chat's title", async () => {
  await using r = rig([{ text: "Hello." }], { object: () => new Text("Test chat.") });
  const t = r.store.createTask({ model: "fake" });
  r.tasks.submit(t.id, { text: "testing", requestId: "req-00001" });
  await settled(r.store, t.id);
  for (let i = 0; i < 100 && !r.model.objects.length; i++) await Bun.sleep(5);
  await Bun.sleep(10);
  expect(r.store.task(t.id)!.title).toBe("testing");
});

test("stop keeps the output a command printed before it was stopped", async () => {
  await using r = rig([{ text: "", calls: [{ tool: "bash", args: { command: "long" } }] }]);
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
});

test("a chat is titled from its first exchange by the background model's answer tool; a title the user set stays", async () => {
  await using r = rig([{ text: "Here are three cheap domains." }, { text: "Done." }], { object: () => ({ title: '"Cheap domain names."' }) });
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
});
