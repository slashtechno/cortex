// `cortex password show|reset`, with core stopped (opens the data) and running (through the admin socket).
import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { adminRoutes } from "../src/http/index.ts";
import { ensurePassword, verifyPassword } from "../src/auth/index.ts";
import { createStore } from "../src/store/index.ts";
import { cleanup, tempDir } from "./helpers.ts";

const cli = (dir: string, ...args: string[]) => {
  const p = Bun.spawnSync(["bun", join(import.meta.dir, "../src/cli.ts"), ...args], { env: { ...process.env, CORTEX_DATA: dir } });
  return { code: p.exitCode, out: p.stdout.toString().trim(), err: p.stderr.toString().trim() };
};

test("show prints the generated password until it is removed; reset works with core stopped", async () => {
  const dir = tempDir();
  const store = createStore(join(dir, "cortex.db"));
  await ensurePassword(store, join(dir, "initial-password"));
  store.close();
  expect(cli(dir, "password", "show").out).toBe(readFileSync(join(dir, "initial-password"), "utf8").trim());
  const reset = cli(dir, "password", "reset");
  expect(reset.code).toBe(0);
  const next = reset.out.split("\n")[0]!;
  const after = createStore(join(dir, "cortex.db"));
  expect(await verifyPassword(after, next)).toBe(true);
  after.close();
  expect(cli(dir, "nope").code).toBe(1);
  cleanup(dir);
});

test("reset goes through the running core's admin socket, which holds the database", async () => {
  const dir = tempDir();
  const store = createStore(join(dir, "cortex.db"));
  const server = Bun.serve({ unix: join(dir, "core.sock"), fetch: adminRoutes({ store, passwordFile: join(dir, "initial-password") }).fetch });
  try {
    const p = Bun.spawn(["bun", join(import.meta.dir, "../src/cli.ts"), "password", "reset"], { env: { ...process.env, CORTEX_DATA: dir }, stdout: "pipe" });
    const out = (await new Response(p.stdout).text()).trim();
    expect(await p.exited).toBe(0);
    expect(await verifyPassword(store, out.split("\n")[0]!)).toBe(true);
    expect(existsSync(join(dir, "initial-password"))).toBe(true);
  } finally {
    server.stop(true);
    store.close();
    cleanup(dir);
  }
});
