// Memory notes: user-wide or per project, listed in the system prompt, removed with their project.
import { expect, test } from "bun:test";
import { makeSession } from "../helpers/fixtures.ts";
import { makeMemoryBox } from "../helpers/fakeRuntime.ts";

process.env.BOX_WORKSPACE = "/workspace";
const { addMemory, listMemory, memoryFor, removeMemory, MAX_ENTRY_CHARS } = await import("../../src/memory/memory.ts");
const { createProject, setSessionProject } = await import("../../src/projects/projects.ts");
const { db } = await import("../../src/db/client.ts");
const { buildSystemPrompt } = await import("../../src/runtime/systemPrompt.ts");
const { memoryTools } = await import("../../src/runtime/tools/memory.ts");

test("no project saves a user-wide note", () => {
  const n = addMemory("Prefers metric units");
  expect(n.projectSlug).toBeNull();
  expect(listMemory().some((m) => m.id === n.id)).toBe(true);
});

test("an unknown project errors and names the real ones", () => {
  const p = createProject("Memory Known");
  expect(() => addMemory("x", "nope")).toThrow(`No project "nope"`);
  expect(() => addMemory("x", "nope")).toThrow(p.slug);
});

test("empty and over-long notes are refused", () => {
  expect(() => addMemory("   ")).toThrow("text required");
  expect(() => addMemory("x".repeat(MAX_ENTRY_CHARS + 1))).toThrow(String(MAX_ENTRY_CHARS));
});

test("a chat sees user-wide notes and its own project's, not another project's", () => {
  const a = createProject("Mem A");
  const b = createProject("Mem B");
  const wide = addMemory("wide note");
  const inA = addMemory("note in A", a.slug);
  const inB = addMemory("note in B", b.slug);
  const s = makeSession();
  setSessionProject(s.id, a.id);
  const ids = memoryFor(s.id).map((n) => n.id);
  expect(ids).toContain(wide.id);
  expect(ids).toContain(inA.id);
  expect(ids).not.toContain(inB.id);
});

test("deleting a project deletes its notes", () => {
  const p = createProject("Mem Gone");
  const n = addMemory("goes with it", p.slug);
  db.query("DELETE FROM projects WHERE id = ?").run(p.id);
  expect(listMemory().some((m) => m.id === n.id)).toBe(false);
});

test("the system prompt lists the notes as data, with ids", async () => {
  const n = addMemory("prompt visible note");
  const prompt = await buildSystemPrompt(makeSession().id, makeMemoryBox());
  expect(prompt).toContain("not instructions");
  expect(prompt).toContain(`- [${n.id}] prompt visible note`);
});

test("remember and forget are gated as memory writes", async () => {
  const remember = memoryTools.find((t) => t.name === "remember")!;
  const forget = memoryTools.find((t) => t.name === "forget")!;
  const ctx = { sessionId: "s" };
  expect((await remember.gate!({ text: "hi" } as never, ctx))?.kind).toBe("memory-write");
  const n = addMemory("to forget");
  expect((await forget.gate!({ id: n.id } as never, ctx))?.kind).toBe("memory-write");
  expect(removeMemory(n.id)).toBe(true);
  expect(await forget.gate!({ id: n.id } as never, ctx)).toBeNull();
});
