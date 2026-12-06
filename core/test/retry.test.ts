// Edit-and-retry cuts the log at a user message, bumps the epoch, expires actions past the cut, and answers the new text.
import { expect, test } from "bun:test";
import { asked, pendingAction, rig, settled, until, view, waiting } from "./helpers.ts";

test("retry replaces a message and what followed, bumps the epoch, and old seqs are never reused", async () => {
  const r = rig([{ text: "first answer" }, { text: "second answer" }, { text: "edited answer" }]);
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "one");
  await settled(r.store, t.id);
  r.send(t.id, "two");
  const before = await until(r.store, t.id, (v) => v.items.filter((i) => i.kind === "assistant").length === 2 && !r.store.liveRun(t.id));
  const two = before.items.find((i) => i.kind === "user" && i.text === "two")!;
  const resets: string[] = [];
  r.store.onReset((id) => resets.push(id));

  await r.runner.retry(t.id, two.seq, "two, edited", "retry-0001");
  const after = await settled(r.store, t.id);
  expect(resets).toEqual([t.id]);
  expect(r.store.task(t.id)!.epoch).toBe(1);
  expect(r.store.task(t.id)!.title).toBe("one");
  expect(after.items.map((i) => (i.kind === "user" || i.kind === "assistant" ? i.text : i.kind))).toEqual(["one", "first answer", "two, edited", "edited answer"]);
  expect(r.store.events(t.id).find((e) => e.type === "message.user" && e.data.text === "two, edited")!.seq).toBeGreaterThan(before.seq);
  expect(
    r.model.requests
      .at(-1)!
      .messages.filter((m) => m.role === "user")
      .map((m) => m.text),
  ).toEqual(["one", "two, edited"]);
  r.close();
});

test("retry while parked ends the run and expires the pending action, which can no longer be approved", async () => {
  const r = rig([{ text: "", calls: [{ tool: "bash", args: { command: "x" } }] }, { text: "fresh" }]);
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "go");
  const v = await waiting(r.store, t.id);
  const id = pendingAction(v);
  const user = v.items.find((i) => i.kind === "user")!;
  await r.runner.retry(t.id, user.seq, "go, differently", "retry-0002");
  const after = await settled(r.store, t.id);
  expect(r.store.action(id)?.state).toBe("expired");
  expect(r.runner.decide(id, "approve").ok).toBe(false);
  expect(r.box.execs).toHaveLength(0);
  expect(after.items.map((i) => i.kind)).toEqual(["user", "assistant"]);
  expect(after.status).toBe("idle");
  // Editing the first message renames the task.
  expect(r.store.task(t.id)!.title).toBe("go, differently");
  r.close();
});

test("retry of the first message keeps a title the user set", async () => {
  const r = rig([{ text: "a" }, { text: "b" }]);
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "first words");
  const v = await settled(r.store, t.id);
  r.store.setTitle(t.id, "My name for it");
  await r.runner.retry(t.id, v.items.find((i) => i.kind === "user")!.seq, "other words", "retry-0005");
  await settled(r.store, t.id);
  expect(r.store.task(t.id)!.title).toBe("My name for it");
  r.close();
});

test("retry of a message sent mid-run closes the run that started before the cut", async () => {
  let release!: () => void;
  const r = rig([{ text: "slow", gate: new Promise((ok) => (release = ok)) }, { text: "redo" }]);
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "one");
  await asked(r.model, 1);
  r.send(t.id, "two");
  const seq = view(r.store, t.id).items.find((i) => i.kind === "user" && i.text === "two")!.seq;
  const retry = r.runner.retry(t.id, seq, "two again", "retry-0003");
  release();
  await retry;
  const v = await settled(r.store, t.id);
  expect(v.status).toBe("idle");
  expect(v.items.filter((i) => i.kind === "user").map((i) => i.kind === "user" && i.text)).toEqual(["one", "two again"]);
  r.close();
});

test("retry refuses a seq that is not a user message", async () => {
  const r = rig([{ text: "hi" }]);
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "one");
  const v = await settled(r.store, t.id);
  const answer = v.items.find((i) => i.kind === "assistant")!;
  const res = await r.runner.retry(t.id, answer.seq, "x", "retry-0004").catch((e) => e);
  expect(res).toBeInstanceOf(Error);
  expect(r.store.task(t.id)!.epoch).toBe(0);
  r.close();
});
