// `cortex password show|reset|set`. Reset and set go through the running core's admin socket, or open the data directly when core is stopped.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createStore } from "./store/index.ts";
import { resetPassword, setPassword } from "./auth/index.ts";

const dataDir = process.env.CORTEX_DATA || new URL("../../data", import.meta.url).pathname;
const passwordFile = join(dataDir, "initial-password");
const socket = join(dataDir, "core.sock");
const [area, command] = process.argv.slice(2);

const fail = (text: string) => {
  console.error(text);
  process.exit(1);
};

if (area !== "password" || (command !== "show" && command !== "reset" && command !== "set")) fail("Usage: cortex password show | reset | set (reads the new password from stdin)");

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
