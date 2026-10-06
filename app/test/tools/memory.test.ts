// update_memory and the memory store: entries with never-reused ids, a size cap on the agent's changes, one-time migration of a markdown memory.
import { beforeEach, expect, test } from "bun:test";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { MEMORY_MAX_CHARS, addMemoryEntry, changeMemory, clearMemory, memoryChars, readMemory, renderMemory } = await import(
  "../../src/memory/memory.ts"
);
const { updateMemoryTool } = await import("../../src/tools/memory.ts");

beforeEach(() => clearMemory());
const run = (args: unknown) => updateMemoryTool.execute(args);
const texts = async () => (await readMemory()).map((e) => e.text);

test("add saves an entry and returns its id", async () => {
  const out = (await run({ action: "add", text: "Prefers terse replies." })) as { id: string };
  expect((await readMemory()).find((e) => e.id === out.id)?.text).toBe("Prefers terse replies.");
});

test("ids are never reused, even after the entry that held one is removed", async () => {
  const a = await changeMemory({ action: "add", text: "one" });
  await changeMemory({ action: "remove", id: a.id });
  const b = await changeMemory({ action: "add", text: "two" });
  expect(b.id).not.toBe(a.id);
});

test("edit rewrites one entry and leaves the others", async () => {
  const keep = await addMemoryEntry("keep me");
  const change = await addMemoryEntry("likes tea");
  await run({ action: "edit", id: change.id, text: "likes green tea" });
  expect(await texts()).toEqual(["keep me", "likes green tea"]);
  expect((await readMemory())[0]!.id).toBe(keep.id);
});

test("remove deletes only the named entry", async () => {
  const a = await addMemoryEntry("a");
  await addMemoryEntry("b");
  await run({ action: "remove", id: a.id });
  expect(await texts()).toEqual(["b"]);
});

test("an unknown id, or a missing field, is an error that changes nothing", async () => {
  await addMemoryEntry("safe");
  await expect(run({ action: "edit", id: "m999", text: "x" })).rejects.toThrow('No memory entry with id "m999"');
  await expect(run({ action: "remove" })).rejects.toThrow("No memory entry");
  await expect(run({ action: "add" })).rejects.toThrow("`text` is empty");
  await expect(run({ action: "add", text: "   " })).rejects.toThrow("`text` is empty");
  expect(await texts()).toEqual(["safe"]);
});

test("there is no whole-memory rewrite", async () => {
  await expect(run({ action: "replace_all", text: "x" })).rejects.toThrow();
  await expect(run({ content: "short" })).rejects.toThrow();
});

test("an add past the cap is refused and memory is untouched", async () => {
  await addMemoryEntry("seed");
  await expect(run({ action: "add", text: "x".repeat(MEMORY_MAX_CHARS) })).rejects.toThrow(`limit is ${MEMORY_MAX_CHARS}`);
  expect(await texts()).toEqual(["seed"]);
});

test("memory already over the cap can still be shortened, but not grown", async () => {
  const big = await addMemoryEntry("a".repeat(MEMORY_MAX_CHARS + 500)); // the user's own edits are not capped
  const other = await addMemoryEntry("stale");
  await run({ action: "remove", id: other.id });
  await expect(run({ action: "add", text: "more" })).rejects.toThrow("limit is");
  await run({ action: "edit", id: big.id, text: "a".repeat(MEMORY_MAX_CHARS + 100) });
  expect(memoryChars(await readMemory())).toBe(MEMORY_MAX_CHARS + 100);
});

test("concurrent changes are not lost", async () => {
  await Promise.all(Array.from({ length: 12 }, (_, i) => changeMemory({ action: "add", text: `fact ${i}` })));
  expect(await readMemory()).toHaveLength(12);
});

test("render lists one entry per line with its id", async () => {
  const a = await addMemoryEntry("first");
  const b = await addMemoryEntry("second");
  expect(renderMemory(await readMemory())).toBe(`[${a.id}] first\n[${b.id}] second`);
});

test("a markdown memory from before entries becomes one entry per line, and the old file is kept", async () => {
  // The store reads its path once at import, so the migration runs in a child process with its own path.
  const dir = await mkdtemp(join(tmpdir(), "cortex-memory-migrate-"));
  await writeFile(join(dir, "memory.md"), "## Facts\n- likes tea\n* likes walks\n\nplain line\n");
  const storeUrl = new URL("../../src/memory/memory.ts", import.meta.url).pathname;
  const child = Bun.spawn(
    [process.execPath, "-e", `const m = await import(${JSON.stringify(storeUrl)}); console.log(JSON.stringify(await m.readMemory()));`],
    { env: { ...process.env, CORTEX_MEMORY_PATH: join(dir, "memory.json") }, stdout: "pipe", stderr: "pipe" }
  );
  const entries = JSON.parse(await new Response(child.stdout).text()) as { id: string; text: string }[];
  expect(entries.map((e) => e.text)).toEqual(["## Facts", "likes tea", "likes walks", "plain line"]);
  expect(entries.map((e) => e.id)).toEqual(["m1", "m2", "m3", "m4"]);
  expect(await readFile(join(dir, "memory.md.migrated"), "utf-8")).toContain("likes tea");
  expect(JSON.parse(await readFile(join(dir, "memory.json"), "utf-8")).next).toBe(5);
});
