import { expect, test } from "bun:test";
import { runProcess } from "../../src/lib/proc.ts";

test("captures stdout, stderr and the exit code", async () => {
  const r = await runProcess(["sh", "-c", "echo out; echo err >&2; exit 3"]);
  expect(r).toEqual({ code: 3, stdout: "out\n", stderr: "err\n", timedOut: false });
});

test("passes stdin through", async () => {
  expect((await runProcess(["cat"], { stdin: "-5 --flag" })).stdout).toBe("-5 --flag");
});

test("kills a process that outlives the timeout", async () => {
  const r = await runProcess(["sleep", "5"], { timeoutMs: 100 });
  expect(r.timedOut).toBe(true);
  expect(r.code).not.toBe(0);
});

test("throws when the binary does not exist", async () => {
  await expect(runProcess(["definitely-not-a-binary-xyz"])).rejects.toThrow();
});
