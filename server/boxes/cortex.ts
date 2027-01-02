#!/usr/bin/env -S bun --config=/dev/null --no-env-file --install=fallback
// A project it is started in cannot run anything here with its own bunfig.toml or .env.
// The "cortex" command in a box. The chat is in a file of its own, so that a browser works without its packages.
import { spawn } from "node:child_process";
import { homedir } from "node:os";

const [first = "", ...rest] = process.argv.slice(2);
if (first === "browser") {
  spawn(`${homedir()}/.cortex/browser`, rest, { stdio: "inherit" }).on("exit", (code) =>
    process.exit(code ?? 1),
  );
} else if (first.startsWith("-") || !process.stdin.isTTY || !process.stdout.isTTY) {
  console.error(
    "Usage: cortex [session id]     Your sessions in this box, live. Without an id it shows a list.",
  );
  console.error("       cortex browser --help   A browser for agents.");
  process.exit(1);
} else {
  try {
    await (await import("./chat.tsx")).show(first);
    process.exit();
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
}
