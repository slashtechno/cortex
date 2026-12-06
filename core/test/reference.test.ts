// docs/reference.md must match the code, and every environment variable the code reads must be described there.
import { expect, test } from "bun:test";
import { join } from "node:path";

test("the generated reference is current", () => {
  const p = Bun.spawnSync(["bun", join(import.meta.dir, "../../scripts/reference.ts"), "--check"], { stderr: "pipe" });
  expect(p.stderr.toString()).toBe("");
  expect(p.exitCode).toBe(0);
});
