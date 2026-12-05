// Each built-in tool against the fake box.
import { expect, test } from "bun:test";
import { fakeBox } from "../src/adapters/fake/box.ts";
import { builtinTools, toToolDef, type ToolContext } from "../src/tools/index.ts";

const tools = builtinTools();
const ctx = (box = fakeBox()): ToolContext => ({ box, cwd: "projects/home/t1", owner: { projectId: "p_home", taskId: "t1" }, callId: "c", executionId: "x_1", signal: new AbortController().signal, onOutput: () => {} });
const run = (name: string, args: object, c = ctx()) => tools.get(name)!.run(tools.get(name)!.schema.parse(args), c);

test("only read is marked safe to replay after a crash besides write; every tool has a JSON schema", () => {
  expect([...tools.values()].filter((t) => t.replay === "safe").map((t) => t.name).sort()).toEqual(["read", "write"]);
  for (const t of tools.values()) expect(toToolDef(t).parameters).toMatchObject({ type: "object" });
  expect(toToolDef(tools.get("bash")!).parameters).toMatchObject({ required: ["command"] });
});

test("bash reports failures, timeouts and spilled output with the file to read", async () => {
  const box = fakeBox((r) =>
    r.command === "fail" ? { output: "boom", exitCode: 2 } : r.command === "slow" ? { output: "", exitCode: null, timedOut: true } : { output: "tail", totalBytes: 90_000, spilled: "x" },
  );
  expect(await run("bash", { command: "fail" }, ctx(box))).toEqual({ ok: false, output: "boom\n[Exit code 2]" });
  expect(await run("bash", { command: "slow", timeout: 5 }, ctx(box))).toEqual({ ok: false, output: "(no output)\n[Stopped after 5 s]" });
  const big = await run("bash", { command: "big" }, ctx(box));
  expect(big.output).toBe("[Output was 90000 bytes; only the end is shown. Full output: .cortex/out/x_1.log]\ntail");
  expect(box.execs[2]).toMatchObject({ id: "x_1", cwd: "projects/home/t1", owner: { taskId: "t1" }, spillPath: ".cortex/out/x_1.log", keepBytes: 30_000 });
});

test("read returns a window of lines and says how to continue", async () => {
  const box = fakeBox();
  box.files.set("projects/home/t1/f.txt", Array.from({ length: 10 }, (_, i) => `line ${i + 1}`).join("\n") + "\n");
  expect((await run("read", { path: "f.txt" }, ctx(box))).output).toBe(Array.from({ length: 10 }, (_, i) => `line ${i + 1}`).join("\n"));
  expect((await run("read", { path: "f.txt", offset: 3, limit: 2 }, ctx(box))).output).toBe("line 3\nline 4\n[Lines 3-4 of 10. Continue with offset 5.]");
  expect(run("read", { path: "missing" }, ctx(box))).rejects.toThrow("does not exist");
});

test("edit replaces exactly one match and refuses none or several", async () => {
  const box = fakeBox();
  box.files.set("projects/home/t1/a.ts", "const a = 1;\nconst b = 1;\n");
  expect(await run("edit", { path: "a.ts", old_text: "= 1", new_text: "= 2" }, ctx(box))).toMatchObject({ ok: false, output: expect.stringContaining("appears 2 times") });
  expect(await run("edit", { path: "a.ts", old_text: "zzz", new_text: "" }, ctx(box))).toMatchObject({ ok: false, output: expect.stringContaining("not found") });
  expect(await run("edit", { path: "a.ts", old_text: "const b = 1", new_text: "const b = 2" }, ctx(box))).toMatchObject({ ok: true, filesChanged: ["projects/home/t1/a.ts"] });
  expect(box.files.get("projects/home/t1/a.ts")).toBe("const a = 1;\nconst b = 2;\n");
});

test("write creates and overwrites, reporting the changed file", async () => {
  const box = fakeBox();
  expect(await run("write", { path: "n/x.md", content: "hi" }, ctx(box))).toEqual({ ok: true, output: "Created n/x.md (2 bytes)", filesChanged: ["projects/home/t1/n/x.md"] });
  expect((await run("write", { path: "n/x.md", content: "hey" }, ctx(box))).output).toBe("Wrote n/x.md (3 bytes)");
});
