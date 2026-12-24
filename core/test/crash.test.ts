// A real kill -9 between tool.started and tool.finished: a safe tool reruns, anything else is reported as maybe run.
import { expect, test } from "bun:test";
import { join } from "node:path";
import { cleanup, lastSent, rig, settled, tempDir } from "./helpers.ts";
import { MAYBE_RAN } from "../src/loop/call.ts";

async function crashMidCall(scenario: "safe" | "unsafe"): Promise<{ dir: string; taskId: string }> {
  const dir = tempDir();
  const child = Bun.spawn(["bun", join(import.meta.dir, "crashChild.ts"), dir, scenario], { stdout: "pipe", stderr: "inherit" });
  let out = "";
  const reader = child.stdout.getReader();
  while (!out.includes("ready ")) {
    const { value, done } = await reader.read();
    if (done) throw new Error(`child exited early: ${out}`);
    out += new TextDecoder().decode(value);
  }
  child.kill("SIGKILL");
  await child.exited;
  return { dir, taskId: out.split("ready ")[1]!.trim() };
}

test("a safe tool cut off by kill -9 runs again after restart", async () => {
  const { dir, taskId } = await crashMidCall("safe");
  await using r = rig([{ text: "recovered" }], { dir });
  r.box.files.set(`projects/home/${taskId}/notes.txt`, "hello");
  r.runner.resume();
  const v = await settled(r.store, taskId);
  expect(r.box.reads).toEqual([`projects/home/${taskId}/notes.txt`]);
  expect(v.items.find((i) => i.kind === "tool")).toMatchObject({ state: "ok", output: "hello" });
  expect(v.items.find((i) => i.kind === "tool" && i.maybeRan)).toBeUndefined();
  expect(r.store.events(taskId).filter((e) => e.type === "tool.started")).toHaveLength(2);
  expect(v.items.at(-1)).toMatchObject({ kind: "assistant", text: "recovered" });
  await r.close();
  cleanup(dir);
}, 20_000);

test("an approved command cut off by kill -9 is not run again; it is marked as maybe run", async () => {
  const { dir, taskId } = await crashMidCall("unsafe");
  await using r = rig([{ text: "recovered" }], { dir });
  r.runner.resume();
  const v = await settled(r.store, taskId);
  expect(r.box.execs).toHaveLength(0);
  expect(v.items.find((i) => i.kind === "tool")).toMatchObject({ state: "error", maybeRan: true, output: MAYBE_RAN, decision: "approved" });
  expect(lastSent(r.model.requests[0]!)).toMatchObject({ role: "tool", text: expect.stringContaining(MAYBE_RAN) });
  expect(v.items.at(-1)).toMatchObject({ kind: "assistant", text: "recovered" });
  await r.close();
  cleanup(dir);
}, 20_000);
