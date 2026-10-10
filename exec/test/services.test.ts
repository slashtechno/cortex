import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { listServices, startService, stopService, tailLog } = await import("../src/services.ts");

const dir = mkdtempSync(join(tmpdir(), "svc-"));
const logPath = join(dir, "logs", "a.log");
afterAll(async () => {
  await stopService("a");
  rmSync(dir, { recursive: true, force: true });
});

test("a service logs, reports running, refuses a second start, and stops its whole group", async () => {
  startService({ slug: "a", command: "echo hello; sleep 30 & wait", cwd: dir, logPath });
  expect(() => startService({ slug: "a", command: "true", cwd: dir, logPath })).toThrow("already running");
  await Bun.sleep(200);
  expect(listServices()).toMatchObject([{ slug: "a", running: true, exitCode: null }]);
  expect(await tailLog(logPath, 10)).toContain("hello");

  await stopService("a");
  expect(listServices()[0]).toMatchObject({ running: false });
});

test("a service that exits reports its code and can be started again", async () => {
  startService({ slug: "a", command: "exit 3", cwd: dir, logPath });
  await Bun.sleep(300);
  expect(listServices()[0]).toMatchObject({ running: false, exitCode: 3 });
  startService({ slug: "a", command: "sleep 30", cwd: dir, logPath });
  expect(listServices()[0]).toMatchObject({ running: true });
});

test("the log of a service that never started is empty", async () => {
  expect(await tailLog(join(dir, "none.log"), 10)).toBe("");
});
