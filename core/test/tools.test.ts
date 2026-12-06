// Each built-in tool against the fake box.
import { expect, test } from "bun:test";
import { fakeBox, type FakeBox } from "../src/adapters/fake/box.ts";
import { builtinTools, toToolDef, type ToolContext } from "../src/tools/index.ts";
import { pendingAction, rig, settled, waiting } from "./helpers.ts";

const tools = builtinTools();

function setup(box: FakeBox = fakeBox()) {
  const r = rig([], { box });
  const task = r.store.createTask({ model: "fake" });
  const cwd = `projects/home/${task.id}`;
  const ctx: ToolContext = {
    box,
    task,
    cwd,
    owner: { projectId: "p_home", taskId: task.id },
    callId: "c",
    executionId: "x_1",
    signal: new AbortController().signal,
    onOutput: () => {},
    jobs: r.jobs,
    spawnChild: (o) => r.tasks.spawnChild(task, o),
    secrets: r.secrets,
    web: r.web,
    browser: r.browser,
    services: r.services,
  };
  const run = (name: string, args: object) => tools.get(name)!.run(tools.get(name)!.schema.parse(args), ctx);
  return { r, box, task, cwd, run };
}

test("only reads, write and job are safe to replay after a crash; every tool has a JSON schema", () => {
  expect(
    [...tools.values()]
      .filter((t) => t.replay === "safe")
      .map((t) => t.name)
      .sort(),
  ).toEqual(["job", "memory_search", "read", "search_chats", "web_fetch", "web_search", "write"]);
  for (const t of tools.values()) expect(toToolDef(t).parameters).toMatchObject({ type: "object" });
  expect(toToolDef(tools.get("bash")!).parameters).toMatchObject({ required: ["command"] });
});

test("bash reports failures, timeouts and spilled output with the file to read", async () => {
  const box = fakeBox((r) =>
    r.command === "fail" ? { output: "boom", exitCode: 2 } : r.command === "slow" ? { output: "", exitCode: null, timedOut: true } : { output: "tail", totalBytes: 90_000, spilled: "x" },
  );
  const { run, cwd, task, r } = setup(box);
  expect(await run("bash", { command: "fail" })).toEqual({ ok: false, output: "boom\n[Exit code 2]" });
  expect(await run("bash", { command: "slow", timeout: 5 })).toEqual({ ok: false, output: "(no output)\n[Stopped after 5 s]" });
  const big = await run("bash", { command: "big" });
  const id = box.execs[2]!.id;
  expect(id).toMatch(/^j_[0-9a-z]{8}$/);
  expect(big.output).toBe(`[Output was 90000 bytes; only the end is shown. Full output: .cortex/out/${id}.log]\ntail`);
  expect(box.execs[2]).toMatchObject({ cwd, owner: { taskId: task.id }, spillPath: `.cortex/out/${id}.log`, keepBytes: 30_000, scan: ".", promoteAfterMs: 120_000 });
  r.close();
});

test("read returns a window of lines and says how to continue", async () => {
  const { run, box, cwd, r } = setup();
  box.files.set(`${cwd}/f.txt`, `${Array.from({ length: 10 }, (_, i) => `line ${i + 1}`).join("\n")}\n`);
  expect((await run("read", { path: "f.txt" })).output).toBe(Array.from({ length: 10 }, (_, i) => `line ${i + 1}`).join("\n"));
  expect((await run("read", { path: "f.txt", offset: 3, limit: 2 })).output).toBe("line 3\nline 4\n[Lines 3-4 of 10. Continue with offset 5.]");
  expect(run("read", { path: "missing" })).rejects.toThrow("does not exist");
  r.close();
});

test("edit replaces exactly one match and refuses none or several", async () => {
  const { run, box, cwd, r } = setup();
  box.files.set(`${cwd}/a.ts`, "const a = 1;\nconst b = 1;\n");
  expect(await run("edit", { path: "a.ts", old_text: "= 1", new_text: "= 2" })).toMatchObject({ ok: false, output: expect.stringContaining("appears 2 times") });
  expect(await run("edit", { path: "a.ts", old_text: "zzz", new_text: "" })).toMatchObject({ ok: false, output: expect.stringContaining("not found") });
  expect(await run("edit", { path: "a.ts", old_text: "const b = 1", new_text: "const b = 2" })).toMatchObject({ ok: true, filesChanged: [`${cwd}/a.ts`] });
  expect(box.files.get(`${cwd}/a.ts`)).toBe("const a = 1;\nconst b = 2;\n");
  r.close();
});

test("write creates and overwrites, reporting the changed file", async () => {
  const { run, cwd, r } = setup();
  expect(await run("write", { path: "n/x.md", content: "hi" })).toEqual({ ok: true, output: "Created n/x.md (2 bytes)", filesChanged: [`${cwd}/n/x.md`] });
  expect((await run("write", { path: "n/x.md", content: "hey" })).output).toBe("Wrote n/x.md (3 bytes)");
  r.close();
});

test("a call that changes files tells list screens, once per path", async () => {
  const r = rig([{ text: "", calls: [{ tool: "write", args: { path: "a.md", content: "x" } }] }, { text: "ok" }]);
  const seen: string[] = [];
  r.store.onChanged((resource, id) => resource === "file" && seen.push(id));
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "go");
  r.runner.decide(pendingAction(await waiting(r.store, t.id)), "approve");
  await settled(r.store, t.id);
  expect(seen).toEqual([`projects/home/${t.id}/a.md`]);
  r.close();
});
