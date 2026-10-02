// workspace_exec keeps the output it already received when a command times out, and bounds what it buffers.
import { expect, test } from "bun:test";
import { mockSrcModule } from "../helpers/mockModule.ts";

let script: (signal: AbortSignal | undefined) => AsyncGenerator<unknown>;
await mockSrcModule("execRpc/client.ts", () => ({
  runInExec: (_sessionId: string, _cmd: string[], opts: { signal?: AbortSignal }) => script(opts.signal),
}) as any);

const { workspaceTools, BoundedText } = await import("../../src/tools/workspace.ts");
const { runWithSession } = await import("../../src/run/context.ts");
const exec = workspaceTools.find((t) => t.name === "workspace_exec")!;

test("a timed-out command returns the stdout and stderr it produced before the timeout", async () => {
  script = async function* (signal) {
    yield { stream: "stdout", chunk: "build step 1 done\n" };
    yield { stream: "stderr", chunk: "warning: slow\n" };
    await new Promise((_, reject) => signal?.addEventListener("abort", () => reject(new Error("aborted"))));
  };
  const out = (await runWithSession("s-exec", () => exec.execute({ command: "make", timeout: 0.1 }))) as {
    stdout: string;
    stderr: string;
    exitCode: number;
  };
  expect(out.exitCode).toBe(-1);
  expect(out.stdout).toBe("build step 1 done\n");
  expect(out.stderr).toContain("warning: slow");
  expect(out.stderr).toContain("timed out");
});

test("a command that completes returns its output and exit code", async () => {
  script = async function* () {
    yield { stream: "stdout", chunk: "hi" };
    yield { exitCode: 3 };
  };
  const out = await runWithSession("s-exec", () => exec.execute({ command: "x" }));
  expect(out).toEqual({ stdout: "hi", stderr: "", exitCode: 3 });
});

test("BoundedText keeps the start and end of very long output and reports what it dropped", () => {
  const b = new BoundedText();
  b.push("START");
  for (let i = 0; i < 30; i++) b.push("m".repeat(100_000));
  b.push("END");
  const text = b.toString();
  expect(text.startsWith("START")).toBe(true);
  expect(text.endsWith("END")).toBe(true);
  expect(text).toContain("characters omitted");
  expect(text.length).toBeLessThan(1_100_000);
});
