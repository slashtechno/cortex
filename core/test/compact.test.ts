// Compaction: everything before the latest turn becomes one summary; the latest turn is sent as it was.
import { expect, test } from "bun:test";
import { resultLimit } from "../src/loop/cap.ts";
import { asked, lastSent, rig, settled, texts, view } from "./helpers.ts";

test("compact summarizes earlier turns into a context.set and keeps the latest turn", async () => {
  await using r = rig([{ text: "a1" }, { text: "a2" }, { text: "- asked one, answered a1" }, { text: "a3" }]);
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "one");
  await settled(r.store, t.id);
  r.send(t.id, "two");
  await settled(r.store, t.id);

  expect(await r.runner.compact(t.id)).toEqual({ compacted: true });
  const summaryRequest = r.model.requests[2]!;
  expect(summaryRequest.tools).toEqual([]);
  expect(texts(summaryRequest)).toContain("one");
  expect(texts(summaryRequest)).not.toContain("two");
  const ctx = r.store.events(t.id).findLast((e) => e.type === "context.set")!;
  const cut = r.store.events(t.id).findLast((e) => e.type === "message.user")!.seq;
  expect(ctx.type === "context.set" && ctx.data).toMatchObject({
    summary: `- asked one, answered a1\n\nEarlier log, before [${cut}]: read_task /t/${t.id} (steps true adds tool output).`,
    keepFrom: cut,
  });

  r.send(t.id, "three");
  const v = await settled(r.store, t.id);
  const asked3 = r.model.requests[3]!;
  expect(asked3.messages.map((m) => m.role)).toEqual(["system", "user", "user", "assistant", "user"]);
  expect(texts(asked3)[1]).toContain("asked one");
  expect(texts(asked3).slice(2)).toEqual(["two", "a2", "three"]);
  expect(v.items.some((i) => i.kind === "compact")).toBe(true);

  // Again right away: only the latest turn is left.
  expect(await r.runner.compact(t.id)).toEqual({ compacted: true });
  expect(await r.runner.compact(t.id)).toMatchObject({ compacted: false, reason: expect.stringContaining("Nothing to compact") });
});

test("a compaction takes the memories the task was last given into its prefix, and the next turn is not told again", async () => {
  await using r = rig([{ text: "a1" }, { text: "a2" }, { text: "summary" }, { text: "a3" }]);
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "one");
  await settled(r.store, t.id);
  r.memories.create({ projectId: "p_home", kind: "fact", text: "Has a cat.", origin: "user", kept: true });
  r.send(t.id, "two");
  await settled(r.store, t.id);
  expect(r.model.requests[1]!.messages[0]!.text).not.toContain("Has a cat.");
  await r.runner.compact(t.id);
  r.send(t.id, "three");
  await settled(r.store, t.id);
  const next = r.model.requests[3]!;
  expect(next.messages[0]!.text).toContain("Has a cat.");
  expect(next.messages.filter((m) => m.text.includes("These replace the ones given before."))).toHaveLength(0);
});

test("a second compaction still names the first one's images and points to its own cut; without read_task there is no pointer", async () => {
  await using r = rig([{ text: "a1" }, { text: "a2" }, { text: "- s1" }, { text: "a3" }, { text: "- s2" }, { text: "a4" }, { text: "- s3" }]);
  const t = r.store.createTask({ model: "fake" });
  r.tasks.submit(t.id, { text: "look", requestId: crypto.randomUUID(), attachments: ["a.png"] });
  await settled(r.store, t.id);
  r.send(t.id, "two");
  await settled(r.store, t.id);
  await r.runner.compact(t.id);
  r.send(t.id, "three");
  await settled(r.store, t.id);
  await r.runner.compact(t.id);
  const summary = () => r.store.events(t.id).findLast((e) => e.type === "context.set")!;
  const second = summary();
  const cut = r.store.events(t.id).findLast((e) => e.type === "message.user")!.seq;
  expect(second.type === "context.set" && second.data.summary).toContain("(read one to view it again): a.png");
  expect(second.type === "context.set" && second.data.summary).toEndWith(`Earlier log, before [${cut}]: read_task /t/${t.id} (steps true adds tool output).`);

  if (second.type !== "context.set") throw new Error("no context.set");
  r.send(t.id, "four");
  await settled(r.store, t.id);
  r.store.append(t.id, "context.set", { ...second.data, summary: undefined, tools: second.data.tools.filter((d) => d.name !== "read_task") });
  await r.runner.compact(t.id);
  const third = summary();
  expect(third.type === "context.set" && third.data.summary).toStartWith("- s3");
  expect(third.type === "context.set" && third.data.summary).not.toContain("read_task");
});

test("compact says so when there is nothing to summarize, and refuses while a run is live", async () => {
  const gate = Promise.withResolvers<void>();
  await using r = rig([{ text: "a1" }, { text: "x", gate: gate.promise }]);
  const t = r.store.createTask({ model: "fake" });
  expect(await r.runner.compact(t.id)).toMatchObject({ compacted: false });
  r.send(t.id, "one");
  await settled(r.store, t.id);
  expect(await r.runner.compact(t.id)).toMatchObject({ compacted: false });
  r.send(t.id, "two");
  await asked(r.model, 2);
  expect(await r.runner.compact(t.id).catch((e) => e.message)).toContain("running");
  gate.resolve();
});

test("an edit-and-retry while the task is being compacted keeps the summary of what it replaced out of the log", async () => {
  const gate = Promise.withResolvers<void>();
  await using r = rig([{ text: "a1" }, { text: "a2" }, { text: "- stale", gate: gate.promise }, { text: "a3" }]);
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "one");
  await settled(r.store, t.id);
  const first = r.store.events(t.id).find((e) => e.type === "message.user")!.seq;
  r.send(t.id, "two");
  await settled(r.store, t.id);
  const compacting = r.runner.compact(t.id);
  await asked(r.model, 3);
  await r.runner.retry(t.id, first, "other", crypto.randomUUID());
  gate.resolve();
  expect(await compacting).toMatchObject({ compacted: false });
  await settled(r.store, t.id);
  expect(r.store.events(t.id).some((e) => e.type === "context.set" && e.data.summary)).toBe(false);
});

const autoSets = (r: ReturnType<typeof rig>, taskId: string) => r.store.events(taskId).filter((e) => e.type === "context.set" && e.data.auto);
// Past 80% of the rig's 32768-token window.
const FULL = { input: 27_000 };

test("the view holds the latest request's input against the model's window, unknown again after a compaction", async () => {
  await using r = rig([{ text: "a1", usage: { input: 1200, cached: 300 } }, { text: "a2" }, { text: "- one" }]);
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "one");
  let v = await settled(r.store, t.id);
  expect(v.window).toMatchObject({ used: 1500, size: 32768 });
  expect(v.window!.system).toBeGreaterThan(0);
  expect(v.window!.tools).toBeGreaterThan(0);
  r.send(t.id, "two");
  v = await settled(r.store, t.id);
  expect(v.window?.used).toBe(10);
  await r.runner.compact(t.id);
  expect(view(r.store, t.id).window).toMatchObject({ used: null, size: 32768 });
});

test("a step that would pass the threshold compacts first, once, and the log shows it", async () => {
  await using r = rig([{ text: "a1", usage: FULL }, { text: "- asked one" }, { text: "a2" }, { text: "a3" }]);
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "one");
  await settled(r.store, t.id);
  r.send(t.id, "two");
  let v = await settled(r.store, t.id);
  expect(autoSets(r, t.id)).toHaveLength(1);
  expect(r.model.requests[1]!.tools).toEqual([]);
  expect(texts(r.model.requests[2]!).slice(1)).toEqual([expect.stringMatching(/^Summary of the earlier conversation:\n- asked one\n\n/), "two"]);
  expect(v.items.map((i) => i.kind)).toEqual(["user", "assistant", "user", "compact", "assistant"]);
  expect(v.items.find((i) => i.kind === "compact")).toMatchObject({ auto: true });
  r.send(t.id, "three");
  v = await settled(r.store, t.id);
  expect(autoSets(r, t.id)).toHaveLength(1);
  expect(r.model.requests).toHaveLength(4);
  expect(v.status).toBe("idle");
});

test("the compaction threshold in Settings, Limits decides when a run compacts", async () => {
  // 27,000 of 32,768 tokens is 82%: past the default 80%, below 90%.
  await using high = rig([{ text: "a1", usage: FULL }, { text: "a2" }]);
  high.settings.update({ compactAt: 90 });
  const t = high.store.createTask({ model: "fake" });
  high.send(t.id, "one");
  await settled(high.store, t.id);
  high.send(t.id, "two");
  await settled(high.store, t.id);
  expect(autoSets(high, t.id)).toHaveLength(0);
  // 20,000 is 61%: below the default, past 60%.
  await using low = rig([{ text: "a1", usage: { input: 20_000 } }, { text: "- asked one" }, { text: "a2" }]);
  low.settings.update({ compactAt: 60 });
  const u = low.store.createTask({ model: "fake" });
  low.send(u.id, "one");
  await settled(low.store, u.id);
  low.send(u.id, "two");
  await settled(low.store, u.id);
  expect(autoSets(low, u.id)).toHaveLength(1);
});

test("the step limit in Settings, Limits stops a run", async () => {
  await using r = rig([{ text: "", calls: [{ tool: "nope", args: {} }] }, { text: "", calls: [{ tool: "nope", args: {} }] }, { text: "done" }]);
  r.settings.update({ maxSteps: 2 });
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "go");
  const v = await settled(r.store, t.id);
  expect(r.model.requests).toHaveLength(2);
  expect(v.items.at(-1)).toMatchObject({ kind: "error", text: "Stopped after 2 steps (Settings, Limits)." });
});

test("a long turn is compacted inside itself, keeping the user's request word for word", async () => {
  await using r = rig([{ text: "", calls: [{ tool: "nope", args: {} }] }, { text: "", calls: [{ tool: "nope", args: {} }], usage: FULL }, { text: "- tried nope twice" }, { text: "done" }]);
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "do the long thing");
  const v = await settled(r.store, t.id);
  expect(v.status).toBe("idle");
  const [set] = autoSets(r, t.id);
  expect(set?.type === "context.set" && set.data.summary).toStartWith("- tried nope twice\n\nThe user's latest message:\n\ndo the long thing\n\n");
  // The cut falls at the first step: everything from it fits in what a compaction keeps.
  expect(r.model.requests[3]!.messages.map((m) => m.role)).toEqual(["system", "user", "assistant", "tool", "assistant", "tool"]);
  expect(texts(r.model.requests[2]!).slice(1)).toEqual(["do the long thing", expect.stringContaining("Summarize")]);
});

test("one very long thought beside a full-size result does not refill the window it was compacted for", async () => {
  const long = `${"word ".repeat(17_600)}So slide 2 is fine.`;
  await using r = rig(
    [{ text: "", thinking: "Look.", calls: [{ tool: "nope", args: {} }] }, { text: "", thinking: long, calls: [{ tool: "web_search", args: { query: "q" } }] }, { text: "- looked" }, { text: "done" }],
    { web: { search: async () => "r".repeat(200_000), fetch: async () => Promise.reject(new Error("no")) } },
  );
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "go");
  expect((await settled(r.store, t.id)).status).toBe("idle");
  expect(autoSets(r, t.id)).toHaveLength(1);
  const kept = r.model.requests.at(-1)!.messages.flatMap((m) => (m.role === "assistant" && m.thinking ? [m.thinking] : []));
  expect(kept.at(-1)).toEndWith("So slide 2 is fine.");
});

test("long thoughts count toward what a compaction keeps as they are sent, by their end", async () => {
  const step = (text: string) => ({ text, thinking: "word ".repeat(9_000), calls: [{ tool: "nope", args: {} }] });
  await using r = rig([{ ...step("s0"), thinking: "Look." }, step("s1"), { ...step("s2"), usage: FULL }, { text: "- started" }, { text: "done" }]);
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "go");
  await settled(r.store, t.id);
  expect(texts(r.model.requests.at(-1)!)).toContain("s1");
});

test("a notice that lands during the step a compaction cuts at is still sent", async () => {
  const gate = Promise.withResolvers<void>();
  await using r = rig([{ text: "s0", calls: [{ tool: "nope", args: { x: "y".repeat(60_000) } }] }, { text: "s1", gate: gate.promise, usage: FULL }, { text: "- started" }, { text: "done" }]);
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "go");
  await asked(r.model, 2);
  r.store.append(t.id, "notice", { source: "system", text: "late" });
  gate.resolve();
  await settled(r.store, t.id);
  expect(texts(r.model.requests.at(-1)!).slice(-2)).toEqual(["s1", "[system] late"]);
});

test("a context-length refusal compacts and retries once, then fails plainly", async () => {
  const refused = { text: "", error: "Ollama 400: request (6024 tokens) exceeds the available context size (2048 tokens), try increasing it" };
  await using r = rig([{ text: "a1" }, refused, { text: "- asked one" }, { text: "a2" }, refused, { text: "- asked two" }, refused]);
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "one");
  await settled(r.store, t.id);
  r.send(t.id, "two");
  let v = await settled(r.store, t.id);
  expect(v.status).toBe("idle");
  expect(v.items.at(-1)).toMatchObject({ kind: "assistant", text: "a2" });
  expect(autoSets(r, t.id)).toHaveLength(1);

  r.send(t.id, "three");
  v = await settled(r.store, t.id);
  expect(v.status).toBe("error");
  expect(v.items.at(-1)).toMatchObject({ kind: "error", text: expect.stringContaining("too long for this model's window") });
  expect(autoSets(r, t.id)).toHaveLength(2);
  expect(r.model.requests).toHaveLength(7);
});

test("a history the background model refuses as too long is summarized by the task's own model", async () => {
  await using r = rig((q) => (q.model === "small" ? { text: "", error: "Ollama 400: prompt too long; exceeded max context length by 37884 tokens" } : { text: q.tools.length ? "a" : "- asked one" }));
  r.models.setChoice("background", { providerId: r.models.providers()[0]!.id, model: "small" });
  const t = r.store.createTask({ model: "fake" });
  for (const text of ["one", "two"]) {
    r.send(t.id, text);
    await settled(r.store, t.id);
  }
  expect(await r.runner.compact(t.id)).toEqual({ compacted: true });
  expect(r.model.requests.slice(-2).map((q) => q.model)).toEqual(["small", "fake"]);
});

test("a failed compaction fails the run with the reason", async () => {
  await using r = rig([{ text: "a1", usage: FULL }, { text: "" }]);
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "one");
  await settled(r.store, t.id);
  r.send(t.id, "two");
  const v = await settled(r.store, t.id);
  expect(v.items.at(-1)).toMatchObject({ kind: "error", text: expect.stringContaining("Compacting the context failed") });
  expect(r.model.requests).toHaveLength(2);
});

test("a takeover after a crash mid-compaction compacts once and keeps the latest turn", async () => {
  const first = rig([
    { text: "a1", usage: FULL },
    { text: "lost", gate: new Promise(() => {}) },
  ]);
  const t = first.store.createTask({ model: "fake" });
  first.send(t.id, "one");
  await settled(first.store, t.id);
  first.send(t.id, "two");
  await asked(first.model, 2);
  expect(first.model.requests).toHaveLength(2);
  first.store.close(); // dies while the summary streams

  await using second = rig([{ text: "- asked one" }, { text: "a2" }], { dir: first.dir });
  second.runner.resume();
  const v = await settled(second.store, t.id);
  expect(autoSets(second, t.id)).toHaveLength(1);
  expect(lastSent(second.model.requests[1]!)).toMatchObject({ role: "user", text: expect.stringContaining("two") });
  expect(v.items.at(-1)).toMatchObject({ kind: "assistant", text: "a2" });
});

test("a takeover after a crash right after compacting goes straight to the step", async () => {
  const first = rig([{ text: "a1", usage: FULL }, { text: "- asked one" }, { text: "lost", gate: new Promise(() => {}) }]);
  const t = first.store.createTask({ model: "fake" });
  first.send(t.id, "one");
  await settled(first.store, t.id);
  first.send(t.id, "two");
  await asked(first.model, 3);
  expect(first.model.requests).toHaveLength(3);
  first.store.close();

  await using second = rig([{ text: "a2" }], { dir: first.dir });
  second.runner.resume();
  const v = await settled(second.store, t.id);
  expect(autoSets(second, t.id)).toHaveLength(1);
  expect(second.model.requests).toHaveLength(1);
  expect(lastSent(second.model.requests[0]!)).toMatchObject({ role: "user", text: expect.stringContaining("two") });
  expect(v.items.at(-1)).toMatchObject({ kind: "assistant", text: "a2" });
});

// A local window raised modestly, as on a 16 GB machine.
const SMALL_LOCAL = 16_384;

test("a huge result on a small local window is cut with a note, kept whole in the task folder, and the run goes on", async () => {
  const huge = Array.from({ length: 2000 }, (_, i) => `result ${i}: https://example.com/${i}`).join("\n");
  await using r = rig([{ text: "", calls: [{ tool: "web_search", args: { query: "everything" } }] }, { text: "done" }], {
    web: { search: async () => huge, fetch: async () => Promise.reject(new Error("no")) },
  });
  const p = r.models.providers()[0]!;
  r.models.update(p.id, { kind: "ollama", name: p.name, url: p.url, options: { numCtx: SMALL_LOCAL } });
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "find it");
  const v = await settled(r.store, t.id);
  const tool = v.items.find((i) => i.kind === "tool");
  const output = tool?.kind === "tool" ? (tool.output ?? "") : "";
  const limit = resultLimit(SMALL_LOCAL, r.settings.get());
  expect(output).toContain(`[Output cut at ${limit} of ${huge.length} characters; the full output is in .cortex/out/`);
  expect(output.indexOf("\n[Output cut")).toBe(limit);
  const path = output.match(/\.cortex\/out\/\S+\.txt/)![0];
  expect([...r.box.files.entries()].find(([k]) => k.endsWith(path))?.[1]).toBe(huge);
  expect(v.status).toBe("idle");
  expect(v.items.at(-1)).toMatchObject({ kind: "assistant", text: "done" });
});

test("the tool result cap in Settings, Limits applies to the next result", async () => {
  const long = "x".repeat(10_000);
  await using r = rig([{ text: "", calls: [{ tool: "web_search", args: { query: "a" } }] }, { text: "done" }], {
    web: { search: async () => long, fetch: async () => Promise.reject(new Error("no")) },
  });
  // 5% of the rig's 32,768-token window, at four characters a token.
  r.settings.update({ resultShare: 5 });
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "find it");
  const v = await settled(r.store, t.id);
  const tool = v.items.find((i) => i.kind === "tool");
  expect(tool?.kind === "tool" ? tool.output : "").toContain("[Output cut at 6553 of 10000 characters;");
});

test("a one-line result is saved with its lines wrapped, so read pages through it without spilling again", async () => {
  const json = JSON.stringify(Array.from({ length: 1600 }, (_, i) => ({ id: i, name: `item ${i}`, tags: ["a", "b"] })));
  expect(json.length).toBeGreaterThan(72_000);
  let path = "";
  await using r = rig(
    (req) => {
      const results = req.messages.filter((m) => m.role === "tool");
      if (!results.length) return { text: "", calls: [{ tool: "web_search", args: { query: "all" } }] };
      path ||= results[0]!.text.match(/\.cortex\/out\/\S+\.txt/)?.[0] ?? "";
      const reads = results.length - 1;
      return reads < 2 ? { text: "", calls: [{ tool: "read", args: { path, offset: 1 + reads * 10, limit: 10 } }] } : { text: "done" };
    },
    { web: { search: async () => json, fetch: async () => Promise.reject(new Error("no")) } },
  );
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "list everything");
  const v = await settled(r.store, t.id);
  const outputs = v.items.flatMap((i) => (i.kind === "tool" ? [i.output ?? ""] : []));
  expect(outputs).toHaveLength(3);
  expect(outputs[0]).toContain("(long lines wrapped). Read it in parts with read and offset.");
  const saved = [...r.box.files.entries()].find(([k]) => k.endsWith(path))![1];
  expect(saved.replaceAll("\n", "")).toBe(json);
  expect(Math.max(...saved.split("\n").map((l) => l.length))).toBeLessThanOrEqual(2000);
  for (const o of outputs.slice(1)) expect(o).not.toContain("Output cut");
  expect(outputs[1]).toContain("[Lines 1-10 of");
  expect(outputs[2]).toContain("[Lines 11-20 of");
  expect(outputs[1]!.slice(0, 20)).toBe(json.slice(0, 20));
  expect(v.items.at(-1)).toMatchObject({ kind: "assistant", text: "done" });
});

test("with no step limit, a run that repeats the same calls and results stops; one that varies them goes on", async () => {
  const same = { text: "", calls: [{ tool: "nope", args: {} }] };
  await using r = rig([same, same, same, same, same, same, { text: "done" }]);
  expect(r.settings.get().maxSteps).toBe(0);
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "go");
  const v = await settled(r.store, t.id);
  expect(r.model.requests).toHaveLength(5);
  expect(v.items.at(-1)).toMatchObject({ kind: "error", text: "Stopped: the same calls returned the same results 5 times in a row." });

  await using varied = rig([...Array.from({ length: 8 }, (_, i) => ({ text: "", calls: [{ tool: "nope", args: { i } }] })), { text: "done" }]);
  const u = varied.store.createTask({ model: "fake" });
  varied.send(u.id, "go");
  await settled(varied.store, u.id);
  expect(varied.model.requests).toHaveLength(9);
});

test("a task offered fewer tools gets the current ones at its next run with the same system text, once, and a compaction keeps its summary", async () => {
  await using r = rig([{ text: "- earlier" }, { text: "a1" }, { text: "a2" }]);
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "one");
  await settled(r.store, t.id);
  const contexts = () => r.store.events(t.id).flatMap((e) => (e.type === "context.set" ? [e.data] : []));
  const first = contexts()[0]!;
  // As an older version left it: compacted, without one of today's tools.
  r.store.append(t.id, "context.set", { ...first, tools: first.tools.slice(1), summary: "- earlier", keepFrom: r.store.events(t.id).at(-1)!.seq + 1 });
  r.send(t.id, "two");
  await settled(r.store, t.id);
  expect(contexts().at(-1)).toEqual({ system: first.system, tools: first.tools, memories: first.memories, memoriesMore: first.memoriesMore, skills: first.skills });
  expect(r.model.requests.at(-1)!.tools.map((x) => x.name)).toEqual(first.tools.map((x) => x.name));
  expect(texts(r.model.requests.at(-1)!)[1]).toContain("Summary of the earlier conversation:\n- earlier");
  const count = contexts().length;
  r.send(t.id, "three");
  await settled(r.store, t.id);
  expect(contexts()).toHaveLength(count);
});
