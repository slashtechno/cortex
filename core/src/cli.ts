// `cortex health`, `cortex password show|reset|set`, `cortex two-factor off`, `cortex passkeys clear`, `cortex db copy <file>`, `cortex secrets forget` and `cortex restore <file>`. Password reset and set, and the database copy, go through the running core's admin socket, or open the data directly when core is stopped.
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { createStore, type Store } from "./store/index.ts";
import { resetPassword, setPassword, twoFactorOff } from "./auth/index.ts";
import { restore, RestoreRefused } from "./lifecycle/restore.ts";
import { VERSION } from "./system/version.ts";
import { USAGE } from "./system/commands.ts";

const dataDir = process.env.CORTEX_DATA || new URL("../../.dev/data", import.meta.url).pathname;
const passwordFile = join(dataDir, "initial-password");
const socket = join(dataDir, "core.sock");
const [area, command] = process.argv.slice(2);

const fail: (text: string) => never = (text) => {
  console.error(text);
  process.exit(1);
};

if (area === "health") {
  // Core answers on its admin socket; a box-only container has none, so its daemon is asked instead.
  const ok = existsSync(socket)
    ? await fetch("http://core/health", { unix: socket }).then(
        (r) => r.ok,
        () => false,
      )
    : await fetch(`http://127.0.0.1:${process.env.BOX_PORT || 8793}/health`).then(
        (r) => r.ok,
        () => false,
      );
  process.exit(ok ? 0 : 1);
}

// A running core answers on its admin socket; changing its data under it would lose its writes.
const coreRunning = () =>
  fetch("http://core/", { unix: socket }).then(
    () => true,
    () => false,
  );

if (area === "secrets") {
  if (command !== "forget") fail(USAGE);
  // Core holds the key in memory and would go on sealing with it.
  if (await coreRunning()) fail("Cortex is running. Stop it first (docker compose stop core), then forget its secrets.");
  const store = createStore(join(dataDir, "cortex.db"));
  const gone = store.forgetSealed();
  store.close();
  rmSync(join(dataDir, "secrets-key"), { force: true });
  const n = (k: number, one: string) => `${k} ${one}${k === 1 ? "" : "s"}`;
  console.log(`Forgot ${n(gone.providers, "provider key")}, ${n(gone.connections, "connection sign-in")} and ${n(gone.secrets, "shell secret")}; push is off on every device.`);
  if (gone.twoFactor) console.log("Two-factor sign-in is off. Set it up again in Settings, Account.");
  if (gone.funnel) console.log("Tailscale Funnel needs two-factor, so it is now Serve (tailnet only).");
  console.log("Start Cortex: a new secrets key is made, or CORTEX_SECRETS_KEY is used. Then add them again.");
  process.exit(0);
}

if (area === "restore") {
  if (!command) fail(USAGE);
  if (await coreRunning()) fail("Cortex is running. Stop it first (docker compose down), then restore.");
  try {
    const { manifest, snapshot, key } = await restore({
      file: resolve(command),
      dataDir,
      skillsDir: process.env.CORTEX_SKILLS || join(dataDir, "work", "skills"),
      workDir: process.env.CORTEX_WORK || join(dataDir, "work"),
      version: VERSION,
      secretsKey: process.env.CORTEX_SECRETS_KEY,
    });
    console.log(`Restored the backup from ${new Date(manifest.createdAt).toISOString()} (Cortex ${manifest.version}).`);
    if (snapshot) console.log(`What was there before is in data/backups/${snapshot}.`);
    if (key) console.log(key);
  } catch (e) {
    fail(e instanceof RestoreRefused ? e.message : `The restore failed: ${e instanceof Error ? e.message : e}`);
  }
  process.exit(0);
}

/** Asks the running core over its admin socket; when core is stopped, does it on the data directly. A 204 answers undefined. */
async function viaCoreOr<T>(path: string, direct: (store: Store) => T | Promise<T>, body?: object): Promise<T> {
  const r = await fetch(`http://core${path}`, { method: "POST", unix: socket, ...(body ? { body: JSON.stringify(body) } : {}) }).catch(() => null);
  if (r?.ok) return (r.status === 204 ? undefined : await r.json()) as T;
  // Core answered with a refusal: opening the data under it would only fail on its lock.
  if (r) fail(((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? `Cortex answered ${r.status}.`);
  const store = createStore(join(dataDir, "cortex.db"));
  try {
    return await direct(store);
  } finally {
    store.close();
  }
}

if (area === "two-factor") {
  if (command !== "off") fail(USAGE);
  const { funnel } = await viaCoreOr("/two-factor/off", (store) => ({ funnel: twoFactorOff(store) }));
  console.log("Two-factor sign-in is off. Sign in with the password, then set it up again in Settings, Account.");
  if (funnel) console.log("Tailscale Funnel needs two-factor, so it is now Serve (tailnet only).");
  process.exit(0);
}

if (area === "passkeys") {
  if (command !== "clear") fail(USAGE);
  const { removed } = await viaCoreOr("/passkeys/clear", (store) => ({ removed: store.deletePasskeys() }));
  console.log(`Removed ${removed} passkey${removed === 1 ? "" : "s"}. Sign in with the password.`);
  process.exit(0);
}

if (area === "db") {
  const file = process.argv[4];
  if (command !== "copy" || !file) fail(USAGE);
  const path = resolve(file);
  if (existsSync(path)) fail(`${path} exists. Give the copy a new name.`);
  await viaCoreOr("/db/copy", (store) => store.snapshotTo(path), { path });
  console.log(`Copied the database to ${path}.`);
  process.exit(0);
}

if (area !== "password" || (command !== "show" && command !== "reset" && command !== "set")) fail(USAGE);

/** One line from stdin; typed characters are not shown when it is a terminal. */
async function readPassword(): Promise<string> {
  const tty = process.stdin.isTTY;
  if (tty) {
    process.stderr.write("New password: ");
    Bun.spawnSync(["stty", "-echo"], { stdin: "inherit" });
  }
  try {
    for await (const line of console) return line;
    return "";
  } finally {
    if (tty) {
      Bun.spawnSync(["stty", "echo"], { stdin: "inherit" });
      process.stderr.write("\n");
    }
  }
}

if (command === "set") {
  const password = (await readPassword()).replace(/\r$/, "");
  if (!password) fail("The password cannot be empty.");
  await viaCoreOr("/password/set", (store) => setPassword(store, password, { file: passwordFile }), { password });
  console.log("Password set. Every signed-in browser was signed out.");
  process.exit(0);
}

if (command === "show") {
  if (!existsSync(passwordFile)) fail("The generated password was removed after the first sign-in. Run `cortex password reset` for a new one.");
  console.log(readFileSync(passwordFile, "utf8").trim());
  process.exit(0);
}

console.log((await viaCoreOr("/password/reset", async (store) => ({ password: await resetPassword(store, passwordFile) }))).password);
console.log("Every signed-in browser was signed out.");
