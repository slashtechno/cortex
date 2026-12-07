// `cortex health`, `cortex password show|reset|set`, `cortex two-factor off`, `cortex passkeys clear` and `cortex restore <file>`. Password reset and set go through the running core's admin socket, or open the data directly when core is stopped.
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createStore } from "./store/index.ts";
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

if (area === "restore") {
  if (!command) fail(USAGE);
  // A running core answers on its admin socket; restoring under it would lose its writes.
  if (
    await fetch("http://core/", { unix: socket }).then(
      () => true,
      () => false,
    )
  )
    fail("Cortex is running. Stop it first (docker compose down), then restore.");
  try {
    const { manifest, snapshot } = await restore({
      file: resolve(command),
      dataDir,
      skillsDir: process.env.CORTEX_SKILLS || join(dataDir, "work", "skills"),
      workDir: process.env.CORTEX_WORK || join(dataDir, "work"),
      version: VERSION,
    });
    console.log(`Restored the backup from ${new Date(manifest.createdAt).toISOString()} (Cortex ${manifest.version}).`);
    if (snapshot) console.log(`What was there before is in data/backups/${snapshot}.`);
    if (!manifest.vaultKey) console.log("The backup has no vault key file: start Cortex with the same CORTEX_VAULT_PASSWORD as when it was made.");
  } catch (e) {
    fail(e instanceof RestoreRefused ? e.message : `The restore failed: ${e instanceof Error ? e.message : e}`);
  }
  process.exit(0);
}

if (area === "two-factor") {
  if (command !== "off") fail(USAGE);
  const viaCore = await fetch("http://core/two-factor/off", { method: "POST", unix: socket }).catch(() => null);
  let funnel: boolean;
  if (viaCore?.ok) funnel = ((await viaCore.json()) as { funnel: boolean }).funnel;
  else {
    const store = createStore(join(dataDir, "cortex.db"));
    funnel = twoFactorOff(store);
    store.close();
  }
  console.log("Two-factor sign-in is off. Sign in with the password, then set it up again in Settings, Account.");
  if (funnel) console.log("Tailscale Funnel needs two-factor, so it is now Serve (tailnet only).");
  process.exit(0);
}

if (area === "passkeys") {
  if (command !== "clear") fail(USAGE);
  const viaCore = await fetch("http://core/passkeys/clear", { method: "POST", unix: socket }).catch(() => null);
  let removed: number;
  if (viaCore?.ok) removed = ((await viaCore.json()) as { removed: number }).removed;
  else {
    const store = createStore(join(dataDir, "cortex.db"));
    removed = store.deletePasskeys();
    store.close();
  }
  console.log(`Removed ${removed} passkey${removed === 1 ? "" : "s"}. Sign in with the password.`);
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
  const viaCore = await fetch("http://core/password/set", { method: "POST", unix: socket, body: JSON.stringify({ password }) }).catch(() => null);
  if (!viaCore?.ok) {
    const store = createStore(join(dataDir, "cortex.db"));
    await setPassword(store, password, { file: passwordFile });
    store.close();
  }
  console.log("Password set. Every signed-in browser was signed out.");
  process.exit(0);
}

if (command === "show") {
  if (!existsSync(passwordFile)) fail("The generated password was removed after the first sign-in. Run `cortex password reset` for a new one.");
  console.log(readFileSync(passwordFile, "utf8").trim());
  process.exit(0);
}

const viaCore = await fetch("http://core/password/reset", { method: "POST", unix: socket }).catch(() => null);
if (viaCore?.ok) {
  console.log(((await viaCore.json()) as { password: string }).password);
} else {
  const store = createStore(join(dataDir, "cortex.db"));
  console.log(await resetPassword(store, passwordFile));
  store.close();
}
console.log("Every signed-in browser was signed out.");
