// `cortex password show|reset`. Reset goes through the running core's admin socket, or opens the data directly when core is stopped.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createStore } from "./store/index.ts";
import { resetPassword } from "./auth/index.ts";

const dataDir = process.env.CORTEX_DATA || new URL("../../data", import.meta.url).pathname;
const passwordFile = join(dataDir, "initial-password");
const socket = join(dataDir, "core.sock");
const [area, command] = process.argv.slice(2);

const fail = (text: string) => {
  console.error(text);
  process.exit(1);
};

if (area !== "password" || (command !== "show" && command !== "reset")) fail("Usage: cortex password show | cortex password reset");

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
