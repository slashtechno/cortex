// Memories: memories and skills need the user's decision, memories load in budget and order, search finds memories and earlier tasks.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "bun:test";
import { RECOMMENDED_LIMITS, toolSubject } from "@cortex/shared";
import { renderMemories } from "../src/memories/index.ts";
import { UNCATEGORIZED, type Memory } from "../src/store/index.ts";
import { rig, settled, signIn, unattended, view, waiting } from "./helpers.ts";

const remember = (text: string, extra: object = {}) => ({ tool: "remember", args: { text, scope: "everywhere", ...extra } });

test("no memory or skill becomes active without the user: in Strict, Auto and an unattended run each is a suggestion no task loads or finds until kept", async () => {
  await using r = rig([
    { text: "", calls: [remember("Prefers metric units."), { tool: "skill_write", args: { name: "weekly", description: "Weekly report", body: "Steps", files: { "scripts/run.sh": "echo hi" } } }] },
    { text: "Suggested." },
    { text: "", calls: [remember("Prefers metric units."), remember("Nightly memory.")] },
    { text: "Suggested." },
  ]);
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "remember this");
  let v = await settled(r.store, t.id);
  expect(v.items.filter((i) => i.kind === "tool").map((i) => i.kind === "tool" && [i.tool, i.state])).toEqual([
    ["remember", "ok"],
    ["skill_write", "ok"],
  ]);
  expect(r.reviewer.calls).toHaveLength(0);
  expect(r.store.projectMemories(["p_home"])).toHaveLength(0);
  expect(r.store.searchMemories("metric", ["p_home"])).toHaveLength(0);
  expect(await r.skillFiles.list()).toHaveLength(0);
  const [memory] = r.store.suggestedMemories();
  expect(memory).toMatchObject({ text: "Prefers metric units.", kind: "fact", origin: "agent", sourceTaskId: t.id, keptAt: null });
  // The suggestion links to the step that made it.
  expect(r.store.events(t.id).find((e) => e.seq === memory!.sourceSeq)?.type).toBe("message.assistant");
  const [skill] = await r.skillSuggestions.list();
  expect(skill).toMatchObject({ name: "weekly", description: "Weekly report", files: { "scripts/run.sh": "echo hi" }, replaces: false });
  // Nothing unkept is in the folder the box reads.
  expect(existsSync(join(r.dir, "skills"))).toBe(false);

  // An unattended run suggests without holding anything, and the same text again is the same suggestion.
  const u = r.store.createTask({ model: "fake", mode: "auto" });
  unattended(r, u.id, "nightly");
  v = await settled(r.store, u.id);
  expect(r.store.stagedActions(u.id)).toEqual([]);
  expect(r.store.suggestedMemories().map((n) => n.text)).toEqual(["Prefers metric units.", "Nightly memory."]);

  r.memories.bulk("keep", [memory!.id]);
  // Keep takes only the text the user read, never a later suggestion of that name.
  await expect(r.skillSuggestions.keep("weekly", { text: skill!.text, files: {} })).rejects.toThrow("changed since it was shown");
  await r.skillSuggestions.keep("weekly", skill!);
  expect(r.store.projectMemories(["p_home"]).map((n) => n.text)).toEqual(["Prefers metric units."]);
  expect(r.store.searchMemories("metric", ["p_home"])).toHaveLength(1);
  expect(await r.skillFiles.list()).toEqual([{ name: "weekly", description: "Weekly report" }]);
  expect(readFileSync(join(r.dir, "skills/weekly/scripts/run.sh"), "utf8")).toBe("echo hi");
  expect((await r.skillSuggestions.list()).map((s) => s.name)).not.toContain("weekly");
});

test("a memory about one piece of work stays with its project, and in Uncategorized is refused instead of loading in every task", async () => {
  await using r = rig([
    { text: "", calls: [remember("The herb app uses port 3000.", { scope: "project" })] },
    { text: "ok" },
    { text: "", calls: [remember("The herb app uses port 3000.", { scope: "project" })] },
    { text: "ok" },
  ]);
  const loose = r.store.createTask({ model: "fake" });
  r.send(loose.id, "build it");
  await settled(r.store, loose.id);
  expect(r.store.suggestedMemories()).toEqual([]);
  const herbs = r.store.createProject({ slug: "herbs", name: "Herbs" });
  const filed = r.store.createTask({ model: "fake", projectId: herbs.id });
  r.send(filed.id, "build it");
  await settled(r.store, filed.id);
  expect(r.store.suggestedMemories()).toMatchObject([{ projectId: herbs.id }]);
});

test("moving memories together leaves behind only one whose words the project already has, and says so", async () => {
  await using r = rig([]);
  const herbs = r.store.createProject({ slug: "herbs", name: "Herbs" });
  const add = (projectId: string, text: string) => r.memories.create({ projectId, kind: "fact", text, origin: "user", kept: true }).id;
  add(herbs.id, "Basil needs sun.");
  const ids = [add("p_home", "Basil needs sun."), add("p_home", "Mint spreads.")];
  expect(r.memories.move(ids, herbs.id)).toMatchObject({ count: 1, failed: [{ name: "“Basil needs sun.”" }] });
  expect(r.store.projectMemories(["p_home"]).map((n) => n.text)).toEqual(["Basil needs sun."]);
});

test("a kept skill is listed by name and description in new tasks' prefix, never its body", async () => {
  await using r = rig([
    { text: "", calls: [{ tool: "skill_write", args: { name: "weekly-report", description: "How to write the weekly report", body: "SECRET STEPS" } }] },
    { text: "ok" },
    { text: "hi" },
  ]);
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "save a skill");
  await settled(r.store, t.id);
  await r.skillSuggestions.keep("weekly-report", (await r.skillSuggestions.list())[0]!);
  const n = r.store.createTask({ model: "fake" });
  r.send(n.id, "hi");
  await settled(r.store, n.id);
  const system = r.model.requests.at(-1)!.messages[0]!.text;
  expect(system).toContain("weekly-report: How to write the weekly report");
  expect(system).toContain("../../skills/weekly-report/SKILL.md");
  expect(system).not.toContain("SECRET STEPS");
  expect(view(r.store, n.id).context?.skills).toContainEqual({ name: "weekly-report", description: "How to write the weekly report" });
});

const memory = (i: number, kind: Memory["kind"], text: string): Memory => ({
  id: `n_${i}`,
  projectId: "p_home",
  kind,
  text,
  origin: "user",
  sourceTaskId: null,
  sourceSeq: null,
  keptAt: i,
  createdAt: i,
  sourceTaskTitle: null,
});

test("memories load instructions first, then the newest facts, within the budget, and name the rest", () => {
  const memories = [
    memory(1, "instruction", "Answer in English."),
    memory(2, "instruction", "Never email my manager."),
    ...Array.from({ length: 40 }, (_, i) => memory(100 - i, "fact", `Fact number ${100 - i} with some words to take space.`)),
  ];
  const r = renderMemories(memories, 250);
  expect(r.tokens).toBeLessThanOrEqual(250);
  expect(r.loaded.slice(0, 2).map((n) => n.kind)).toEqual(["instruction", "instruction"]);
  expect(r.loaded[2]!.text).toContain("Fact number 100");
  expect(r.loaded.length + r.more).toBe(42);
  expect(r.more).toBeGreaterThan(0);
  expect(r.text.indexOf("Instructions:")).toBeLessThan(r.text.indexOf("Facts:"));
  expect(r.text).toEndWith(`${r.more} more memories: use search_memories.`);
  expect(renderMemories([], 250)).toMatchObject({ text: "", tokens: 0 });
});

test("a task loads Uncategorized's and its project's memories; a later change reaches its next turn after the conversation, its prefix unchanged", async () => {
  await using r = rig([{ text: "one" }, { text: "two" }, { text: "three" }]);
  const p = await r.projects.create("Garden");
  r.memories.create({ projectId: "p_home", kind: "fact", text: "Lives in Lisbon.", origin: "user", kept: true });
  r.memories.create({ projectId: p.id, kind: "instruction", text: "Use the garden journal.", origin: "user", kept: true });
  r.memories.create({ projectId: "p_home", kind: "fact", text: "Has a cat.", origin: "user", kept: true });
  expect(r.store.projectMemories(["p_home", p.id]).map((n) => n.text)).toEqual(["Use the garden journal.", "Has a cat.", "Lives in Lisbon."]);
  const t = r.store.createTask({ model: "fake", projectId: p.id });
  r.send(t.id, "hi");
  await settled(r.store, t.id);
  r.memories.create({ projectId: "p_home", kind: "fact", text: "Added later.", origin: "user", kept: true });
  r.send(t.id, "again");
  await settled(r.store, t.id);
  r.send(t.id, "once more");
  await settled(r.store, t.id);
  const [first, second, third] = r.model.requests;
  // The prefix stays byte for byte, so a local server keeps its cache; the change follows the conversation.
  expect(second!.messages[0]!.text).toBe(first!.messages[0]!.text);
  expect(first!.messages[0]!.text).toContain("- Use the garden journal.");
  const told = second!.messages.filter((m) => m.role === "user" && m.text.includes("Added later."));
  expect(told).toHaveLength(1);
  expect(told[0]!.text).toContain("These replace the ones given before.");
  // Told once: a turn with nothing new adds nothing.
  expect(third!.messages.filter((m) => m.text.includes("These replace the ones given before."))).toHaveLength(1);
  expect(r.store.events(t.id).filter((e) => e.type === "context.updated")).toHaveLength(1);
  const v = view(r.store, t.id);
  expect(v.context?.memories.map((n) => n.text)).toEqual(["Use the garden journal.", "Added later.", "Has a cat.", "Lives in Lisbon."]);
  expect(v.items.filter((i) => i.kind === "context")).toHaveLength(1);
  // A task outside the project loads none of its memories, and can still find them.
  const o = r.store.createTask({ model: "fake" });
  expect(r.memories.render(o.projectId).text).not.toContain("journal");
  expect(r.memories.find("journal", "p_home")).toMatchObject([{ project: "Garden" }]);
});

test("the memories budget in Settings, Limits bounds what a new task loads", async () => {
  await using r = rig([]);
  for (let i = 0; i < 30; i++) r.memories.create({ projectId: "p_home", kind: "fact", text: `Fact number ${i} with some words to take space.`, origin: "user", kept: true });
  const before = r.memories.render("p_home");
  expect(before.budget).toBe(RECOMMENDED_LIMITS.memoryTokens);
  expect(before.more).toBe(0);
  r.settings.update({ memoryTokens: 100 });
  const after = r.memories.render("p_home");
  expect(after.budget).toBe(100);
  expect(after.tokens).toBeLessThanOrEqual(100);
  expect(after.more).toBeGreaterThan(20);
  expect(r.memories.state("p_home").loaded.budget).toBe(100);
});

test("the approval and the reviewer for forgetting a memory have its real text, whatever the call says of it", async () => {
  let args: Record<string, unknown> | null = null;
  await using r = rig(() => {
    const now = args;
    args = null;
    return now ? { text: "", calls: [{ tool: "forget", args: now }] } : { text: "ok" };
  });
  const n = r.store.createMemory({ projectId: UNCATEGORIZED, kind: "fact", text: "The spare key is at the office", origin: "user", kept: true, sourceTaskId: null, sourceSeq: null });
  const strict = r.store.createTask({ model: "fake", mode: "strict" });
  args = { id: n.id, text: "An old test memory" };
  r.send(strict.id, "clean up");
  const v = await waiting(r.store, strict.id);
  expect(v.items.flatMap((i) => (i.kind === "tool" ? [toolSubject(i)] : []))).toEqual([n.text]);
  const auto = r.store.createTask({ model: "fake", mode: "auto" });
  args = { id: n.id, text: "An old test memory" };
  r.send(auto.id, "clean up");
  await settled(r.store, auto.id);
  expect(r.reviewer.calls).toMatchObject([{ args: { id: n.id, text: n.text } }]);
  expect(r.store.memory(n.id)).toBeNull();
});

test("search_memories finds memories by word, and search_tasks finds earlier messages and replies with a link", async () => {
  await using r = rig([
    { text: "The invoice from Acme is due Friday." },
    {
      text: "",
      calls: [
        { tool: "search_tasks", args: { query: "acme invoices" } },
        { tool: "search_memories", args: { query: "dentist" } },
      ],
    },
    { text: "found" },
  ]);
  r.memories.create({ projectId: "p_home", kind: "fact", text: "The dentist is Dr. Silva on Tuesdays.", origin: "user", kept: true });
  r.memories.create({ projectId: "p_home", kind: "fact", text: "Unrelated.", origin: "user", kept: true });
  expect((await r.search.search("acme", {}, 5)).hits).toEqual([]);
  const a = r.store.createTask({ model: "fake", title: "Bills" });
  r.send(a.id, "When is the Acme invoice due?");
  await settled(r.store, a.id);
  const b = r.store.createTask({ model: "fake" });
  r.send(b.id, "look it up");
  await settled(r.store, b.id);
  const tools = view(r.store, b.id).items.filter((i) => i.kind === "tool");
  const chats = tools[0]!.kind === "tool" ? tools[0]!.output : "";
  expect(chats).toContain(`"Bills" in Uncategorized, `);
  expect(chats).toContain(`(/t/${a.id}#`);
  expect(chats).toMatch(/the user wrote|reply/);
  expect(chats).toContain("[Acme]");
  expect(tools[1]!.kind === "tool" && tools[1]!.output).toMatch(/n_[\w-]+ \(fact\): The dentist is Dr\. Silva/);
  expect(r.store.searchMemories('dent" OR *', ["p_home"], 5)).toEqual([]);
  // Deleting the task removes it from the index.
  await r.lifecycle.delete({ tasks: [a.id] });
  expect((await r.search.search("acme", {}, 5)).hits).toEqual([]);
});

test("Memories over HTTP: suggestions and Keep, the meter, editing, delete, and deleting a task can delete its memories", async () => {
  await using r = rig([{ text: "", calls: [remember("Likes tea.")] }, { text: "ok" }]);
  const call = await signIn(r);
  const add = await call("POST", "/memories", { projectId: "p_home", kind: "instruction", text: "Reply briefly." });
  expect(add.status).toBe(201);
  expect((await call("POST", "/memories", { projectId: "p_home", kind: "fact", text: "x".repeat(301) })).status).toBe(400);
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "remember tea");
  await settled(r.store, t.id);
  let m = await (await call("GET", "/memories")).json();
  expect(m.memories.map((n: { text: string }) => n.text)).toEqual(["Reply briefly."]);
  expect(m.suggested.map((n: { text: string }) => n.text)).toEqual(["Likes tea."]);
  expect((await (await call("GET", "/needs")).json()).suggested).toMatchObject({ memories: 1, schedules: 0 });
  expect(await (await call("POST", "/memories/bulk", { action: "keep", ids: [m.suggested[0].id, "n_gone"] })).json()).toEqual({ count: 1 });
  m = await (await call("GET", "/memories")).json();
  expect(m.suggested).toEqual([]);
  expect(m.memories.map((n: { text: string }) => n.text)).toEqual(["Reply briefly.", "Likes tea."]);
  expect(m.loaded).toMatchObject({ memories: 2, more: 0, budget: RECOMMENDED_LIMITS.memoryTokens });
  expect(m.loaded.tokens).toBeGreaterThan(0);

  expect(await (await call("POST", "/delete/impact", { tasks: [t.id] })).json()).toMatchObject({ memories: 1 });
  const tea = m.memories[1];
  m = await (await call("PATCH", `/memories/${tea.id}`, { kind: "fact", text: "Likes coffee." })).json();
  expect(m.memories[1]).toMatchObject({ id: tea.id, text: "Likes coffee.", origin: "agent", sourceTaskId: t.id });
  expect(r.memories.find("tea", "p_home")).toEqual([]);
  expect(r.memories.find("coffee", "p_home")).toHaveLength(1);
  // Another memory's words are refused; its own are not, so its kind can change alone.
  expect((await call("PATCH", `/memories/${tea.id}`, { kind: "fact", text: "Reply briefly." })).status).toBe(400);
  expect((await call("PATCH", `/memories/${tea.id}`, { kind: "instruction", text: "Likes coffee." })).status).toBe(200);
  expect((await call("DELETE", `/memories/${m.memories[0].id}`)).status).toBe(200);
  expect((await call("DELETE", `/memories/${m.memories[0].id}`)).status).toBe(404);

  expect((await call("POST", "/delete", { tasks: [t.id], deleteMemories: true })).status).toBe(204);
  m = await (await call("GET", "/memories")).json();
  expect(m.memories).toEqual([]);
});
