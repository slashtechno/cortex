// `cortex password show|reset|set`, with core stopped (opens the data) and running (through the admin socket).
import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Database } from "bun:sqlite";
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

test("set reads the new password from stdin, signs every device out, and refuses an empty one", async () => {
  const dir = tempDir();
  const store = createStore(join(dir, "cortex.db"));
  await ensurePassword(store, join(dir, "initial-password"));
  store.createDevice({ sessionHash: "h", label: "phone", expiresAt: Date.now() + 1e9 });
  store.close();
  const set = (input: string) =>
    Bun.spawnSync(["bun", join(import.meta.dir, "../src/cli.ts"), "password", "set"], { env: { ...process.env, CORTEX_DATA: dir }, stdin: new TextEncoder().encode(input) });
  expect(set("\n").exitCode).toBe(1);
  const ok = set("a\n");
  expect(ok.exitCode).toBe(0);
  expect(ok.stdout.toString()).not.toContain("a\n");
  const after = createStore(join(dir, "cortex.db"));
  expect(await verifyPassword(after, "a")).toBe(true);
  expect(after.device("h")).toBeNull();
  expect(existsSync(join(dir, "initial-password"))).toBe(false);
  after.close();
  cleanup(dir);
});

test("two-factor off works with core stopped and drops Funnel to Serve", () => {
  const dir = tempDir();
  const store = createStore(join(dir, "cortex.db"));
  store.setHome({ totpSecret: "sealed", totpOn: 1, recoveryCodes: "[]", tailscaleMode: "funnel" });
  store.close();
  const off = cli(dir, "two-factor", "off");
  expect(off.code).toBe(0);
  expect(off.out).toContain("now Serve");
  const after = createStore(join(dir, "cortex.db"));
  expect([after.home().totpOn, after.home().totpSecret, after.home().tailscaleMode]).toEqual([0, null, "serve"]);
  after.close();
  expect(cli(dir, "two-factor", "on").code).toBe(1);
  cleanup(dir);
});

test("passkeys clear removes every passkey, through the running core or with it stopped", async () => {
  const dir = tempDir();
  const add = (s: ReturnType<typeof createStore>, id: string) => s.addPasskey({ credentialId: id, publicKey: new Uint8Array([1]), counter: 0, transports: [], name: "Mac", rpId: "localhost" });
  const store = createStore(join(dir, "cortex.db"));
  add(store, "a");
  add(store, "b");
  const server = Bun.serve({ unix: join(dir, "core.sock"), fetch: adminRoutes({ store, passwordFile: join(dir, "initial-password") }).fetch });
  try {
    const p = Bun.spawn(["bun", join(import.meta.dir, "../src/cli.ts"), "passkeys", "clear"], { env: { ...process.env, CORTEX_DATA: dir }, stdout: "pipe" });
    expect((await new Response(p.stdout).text()).trim()).toStartWith("Removed 2 passkeys.");
    expect(await p.exited).toBe(0);
    expect(store.passkeys()).toEqual([]);
    add(store, "c");
  } finally {
    server.stop(true);
    store.close();
  }
  const stopped = cli(dir, "passkeys", "clear");
  expect([stopped.code, stopped.out]).toEqual([0, "Removed 1 passkey. Sign in with the password."]);
  expect(cli(dir, "passkeys", "list").code).toBe(1);
  cleanup(dir);
});

test("db copy writes a whole database through the running core, which holds the lock, and refuses an existing file", async () => {
  const dir = tempDir();
  const store = createStore(join(dir, "cortex.db"));
  await ensurePassword(store, join(dir, "initial-password"));
  const server = Bun.serve({ unix: join(dir, "core.sock"), fetch: adminRoutes({ store, passwordFile: join(dir, "initial-password") }).fetch });
  const copy = (file: string) => Bun.spawn(["bun", join(import.meta.dir, "../src/cli.ts"), "db", "copy", file], { env: { ...process.env, CORTEX_DATA: dir }, stderr: "pipe" }).exited;
  try {
    const file = join(dir, "copy.db");
    expect(await copy(file)).toBe(0);
    const copied = new Database(file, { readonly: true });
    expect(copied.query<{ integrity_check: string }, []>("PRAGMA integrity_check").get()?.integrity_check).toBe("ok");
    copied.close();
    expect(await copy(file)).toBe(1);
  } finally {
    server.stop(true);
    store.close();
    cleanup(dir);
  }
});
