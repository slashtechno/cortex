// The process dies while a command is running; the next process finishes the run on its own.
import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeRig, say, until } from "./helpers.ts";

test("a hard-killed process leaves a run that the next process finishes without anyone pressing Resume", async () => {
  const dir = mkdtempSync(join(tmpdir(), "crash-"));
  const child = Bun.spawn(["bun", join(import.meta.dir, "crashChild.ts"), dir], { stdout: "pipe", stderr: "inherit", env: process.env });
  let out = "";
  const reader = child.stdout.getReader();
  while (!out.includes("ready ")) out += new TextDecoder().decode((await reader.read()).value);
  const id = out.split("ready ")[1]!.trim();
  child.kill("SIGKILL");
  await child.exited;

  const rig = await makeRig([say("recovered after the crash")], { dir });
  try {
    const v = await until(() => rig.runtime.view(id), (x) => x.status === "FINISHED" || x.status === "ERROR", 20000, "the run to finish after restart");
    expect(v.status).toBe("FINISHED");
    expect(v.items.find((i) => i.kind === "tool")).toMatchObject({ status: "error" });
    expect(v.items.at(-1)).toMatchObject({ kind: "assistant", text: "recovered after the crash" });
  } finally {
    await rig.close();
  }
}, 40000);
