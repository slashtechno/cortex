// update_memory: append, or replace text that matches once. It cannot rewrite the file, and it stays under a size cap.
import { beforeEach, expect, test } from "bun:test";

const { MEMORY_MAX_CHARS, applyMemoryEdit, readMemory, writeMemory } = await import("../../src/memory/memory.ts");
const { updateMemoryTool } = await import("../../src/tools/memory.ts");

beforeEach(() => writeMemory(""));
const run = (args: unknown) => updateMemoryTool.execute(args);

test("add writes a note to an empty file and appends the next one on its own line", async () => {
  await run({ add: "Prefers terse replies." });
  await run({ add: "Timezone is America/Chicago." });
  expect(await readMemory()).toBe("Prefers terse replies.\nTimezone is America/Chicago.\n");
});

test("old and new replace one match, and an empty new deletes it", async () => {
  await writeMemory("likes tea\nlikes coffee\n");
  await run({ old: "likes tea", new: "likes green tea" });
  expect(await readMemory()).toBe("likes green tea\nlikes coffee\n");
  await run({ old: "likes coffee\n", new: "" });
  expect(await readMemory()).toBe("likes green tea\n");
});

test("a replace that matches nothing, or more than one place, changes nothing", async () => {
  await writeMemory("a note\na note\n");
  await expect(run({ old: "missing", new: "x" })).rejects.toThrow("not found");
  await expect(run({ old: "a note", new: "x" })).rejects.toThrow("more than once");
  expect(await readMemory()).toBe("a note\na note\n");
});

test("there is no way to replace the whole file with a short string", async () => {
  await writeMemory("important fact one\nimportant fact two\n");
  await expect(run({ content: "short" })).rejects.toThrow("Pass either");
  await expect(run({ old: "important fact one", new: undefined })).rejects.toThrow("needs a `new`");
  await expect(run({ add: "x", old: "important", new: "y" })).rejects.toThrow("Pass either");
  expect(await readMemory()).toBe("important fact one\nimportant fact two\n");
});

test("an add past the cap is refused and the file is untouched", async () => {
  await writeMemory("seed\n");
  await expect(run({ add: "x".repeat(MEMORY_MAX_CHARS) })).rejects.toThrow(`limit is ${MEMORY_MAX_CHARS}`);
  expect(await readMemory()).toBe("seed\n");
});

test("a file already over the cap can still be shortened, but not grown", () => {
  const big = `head\n${"a".repeat(MEMORY_MAX_CHARS + 500)}\nstale note to drop\n`;
  expect(big.length).toBeGreaterThan(MEMORY_MAX_CHARS);
  const shorter = applyMemoryEdit(big, { old: "stale note to drop\n", new: "" });
  expect(shorter.length).toBeLessThan(big.length);
  expect(() => applyMemoryEdit(big, { add: "more" })).toThrow("limit is");
});
