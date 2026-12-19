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
    resultChars: 60_000,
    fileBytes: 2 * 1024 ** 3,
    signal: new AbortController().signal,
    onOutput: () => {},
    jobs: r.jobs,
    spawnChild: (o) => r.tasks.spawnChild(task, o),
    steerChild: (o) => ("prompt" in o ? r.tasks.continueChild(task, o.task, o.prompt, "c1") : { ok: false, output: "not here" }),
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
  ).toEqual(["job", "memory_search", "read", "read_task", "search_tasks", "web_fetch", "web_search", "write"]);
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
  expect(big.output).toBe(`[Only the end of the output is shown below: it was 90000 bytes. All of it is in .cortex/out/${id}.log; search it with grep or read it in parts.]\ntail`);
  expect(box.execs[2]).toMatchObject({ cwd, owner: { taskId: task.id }, spillPath: `.cortex/out/${id}.log`, keepBytes: expect.any(Number), scan: ".", promoteAfterMs: 120_000 });
  r.close();
});

test("read returns a window of lines and says how to continue", async () => {
  const { run, box, cwd, r } = setup();
  box.files.set(`${cwd}/f.txt`, `${Array.from({ length: 10 }, (_, i) => `line ${i + 1}`).join("\n")}\n`);
  expect((await run("read", { path: "f.txt" })).output).toBe(Array.from({ length: 10 }, (_, i) => `line ${i + 1}`).join("\n"));
  expect((await run("read", { path: "f.txt", offset: 3, limit: 2 })).output).toBe("line 3\nline 4\n[Lines 3-4 of 10. Continue with offset 5.]");
  await expect(run("read", { path: "missing" })).rejects.toThrow("does not exist");
  expect(await run("read", { path: "f.txt", offset: 11 })).toEqual({ ok: false, output: "f.txt has 10 lines." });
  r.close();
});

/** Reads page after page as the notes say, checking each fits a result, and returns the pages without their notes. */
async function pages(run: (name: string, args: object) => Promise<{ ok: boolean; output: string }>, path: string) {
  const out: string[] = [];
  for (let offset = 1; offset; ) {
    const { ok, output } = await run("read", { path, offset });
    expect(ok).toBe(true);
    expect(output.length).toBeLessThanOrEqual(60_000);
    const note = output.slice(output.lastIndexOf("\n[Lines "));
    out.push(output.slice(0, -note.length));
    offset = Number(/Continue with offset (\d+)/.exec(note)?.[1] ?? 0);
  }
  return out;
}

test("read's pages end on a whole line within what a result may hold, so a long file reads through without being cut", async () => {
  const { run, box, cwd, r } = setup();
  const text = Array.from({ length: 400 }, (_, i) => `${i} ${"x".repeat(1900)}`).join("\n");
  box.files.set(`${cwd}/.cortex/out/x_0.txt`, text);
  const got = await pages(run, ".cortex/out/x_0.txt");
  expect(got.length).toBeGreaterThan(10);
  expect(got.join("\n")).toBe(text);
  r.close();
});

test("read wraps a file whose one line is longer than a page, says so, and pages through all of it", async () => {
  const { run, box, cwd, r } = setup();
  const json = JSON.stringify(Array.from({ length: 9000 }, (_, i) => ({ id: i, name: `item ${i}` })));
  expect(json.length).toBeGreaterThan(250_000);
  box.files.set(`${cwd}/data.json`, `${json}\n`);
  const first = (await run("read", { path: "data.json" })).output;
  expect(first).toContain("Lines too long for a page are shown wrapped. Continue with offset 30.]");
  expect((await pages(run, "data.json")).join("\n").replaceAll("\n", "")).toBe(json);
  // A long line that fits a page is left as it is.
  box.files.set(`${cwd}/prose.md`, `${"word ".repeat(1000)}\nend\n`);
  expect((await run("read", { path: "prose.md" })).output).toBe(`${"word ".repeat(1000)}\nend`);
  r.close();
});

test("read pages a 5 MB file by lines from any offset", async () => {
  const { run, box, cwd, r } = setup();
  const count = 250_000;
  box.files.set(`${cwd}/big.log`, Array.from({ length: count }, (_, i) => `line ${String(i + 1).padStart(7, "0")} of text\n`).join(""));
  expect((await run("read", { path: "big.log", offset: 249_999, limit: 1 })).output).toBe(`line 0249999 of text\n[Lines 249999-249999 of ${count}. Continue with offset 250000.]`);
  const last = (await run("read", { path: "big.log", offset: 248_500 })).output;
  expect(last).toStartWith("line 0248500 of text\n");
  expect(last).toEndWith(`line 0250000 of text\n[Lines 248500-${count} of ${count}.]`);
  expect(await run("read", { path: "big.log", offset: count + 1 })).toEqual({ ok: false, output: `big.log has ${count} lines.` });
  r.close();
});

test("read pages through a file that is one line of several megabytes, keeping each character whole", async () => {
  const { run, box, cwd, r } = setup();
  const line = "żółw 🐢 ".repeat(300_000);
  expect(Buffer.byteLength(line)).toBeGreaterThan(3 * 1024 * 1024);
  box.files.set(`${cwd}/one.txt`, line);
  const got = await pages(run, "one.txt");
  expect(got.length).toBeGreaterThan(50);
  expect(got.join("\n").replaceAll("\n", "")).toBe(line);
  expect(got.join("")).not.toContain("\uFFFD");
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

test("a call to a missing tool or without a needed argument is marked not run and says how to correct it", async () => {
  const r = rig([
    {
      text: "",
      calls: [
        { tool: "post", args: {} },
        { tool: "read", args: {} },
      ],
    },
    { text: "ok" },
  ]);
  const t = r.store.createTask({ model: "fake" });
  r.send(t.id, "go");
  await settled(r.store, t.id);
  const [missing, invalid] = r.store.events(t.id).flatMap((e) => (e.type === "tool.finished" ? [e.data.output] : []));
  expect(missing).toStartWith("NOT RUN: this task has no tool named post. Its tools are: bash, read, ");
  expect(invalid).toBe("NOT RUN: invalid arguments. path is required. Call read again with them corrected.");
  r.close();
});

test("the schedule tool refuses a time with no UTC offset and says the time now on the user's clock", async () => {
  const { run, r } = setup();
  const set = (at: string) => run("schedule", { title: "Call the dentist", instruction: "Remind the user to call the dentist.", at });
  for (const at of ["tomorrow 09:00", "2026-12-08T09:00:00"]) {
    const refused = await set(at);
    expect(refused.ok).toBe(false);
    expect(refused.output).toMatch(
      /^NOT SET: nothing was scheduled\. at must be an ISO 8601 time with its UTC offset, such as .*\. It is now \w+, \d+ \w+ \d{4} at \d\d:\d\d \(.+, UTC[+-]\d\d:\d\d\)\.$/,
    );
  }
  expect(r.schedules.list()).toEqual([]);
  expect((await set("2030-12-08T09:00:00+01:00")).ok).toBe(true);
  expect(r.schedules.list()[0]!.timing).toEqual({ kind: "once", at: Date.parse("2030-12-08T08:00:00Z") });
  r.close();
});

test("a web_fetch part leaves room for a long address after redirects, so the next offset is never cut off", async () => {
  const { run, r } = setup();
  const far = `https://example.com/${"x".repeat(3000)}`;
  r.web.fetch = async (_url, { maxChars }) => ({ url: far, status: 200, contentType: "text/plain", text: "a".repeat(100_000).slice(0, maxChars), truncated: maxChars < 100_000 });
  const page = (await run("web_fetch", { url: "https://short.example/" })).output;
  expect(page.length).toBeLessThanOrEqual(60_000);
  const next = Number(page.match(/\[More follows\. Continue with offset (\d+)\.\]$/)?.[1]);
  expect(page.split("\n").at(-2)!.length).toBe(next);
  r.close();
});
