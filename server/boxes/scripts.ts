import { readFileSync } from "node:fs";
import { quote } from "./shell.ts";

const read = (name: string) => readFileSync(new URL(name, import.meta.url), "utf8");
const cortex = read("./cortex.ts");
const chat = read("./chat.tsx");
const gpg = read("./gpg.sh");
const browser = read("./browser.sh");
const openCodePlugin = read("../engines/opencode/index.js");

/** What chat.tsx uses, in the versions it is tested with here. */
const { devDependencies } = JSON.parse(read("../../package.json"));
const packages = JSON.stringify({
  dependencies: Object.fromEntries(
    ["ink", "ink-select-input", "ink-text-input", "react"].map((name) => [name, devDependencies[name]]),
  ),
});

/** Only Cortex's own. Another program called cortex stays. */
const removeLink = 'case "$(readlink ~/.local/bin/cortex)" in ~/.cortex/*) rm ~/.local/bin/cortex; esac';

/**
 * Takes out everything Cortex put in a box: agents and their conversations, sign-ins, copies of files for undo,
 * and the command. The folders that sessions worked in are the user's and stay, and so does Chromium.
 */
export const cleanUp = `
  systemctl --user stop 'cortex-????????.service' 2>/dev/null
  rm -rf ~/.cortex /tmp/cortex-git-*.sock
  ${removeLink}`;

/** Puts Cortex's scripts in a box, but not over another program called cortex. */
export const commandSetup = (port: number, token: string) => `
  set -e
  umask 077; mkdir -p ~/.cortex ~/.local/bin
  echo 'http://127.0.0.1:${port}/box ${token}' > ~/.cortex/address
  printf %s ${quote(gpg)} > ~/.cortex/gpg; chmod 755 ~/.cortex/gpg
  printf %s ${quote(browser)} > ~/.cortex/browser; chmod 755 ~/.cortex/browser
  mkdir -p ~/.cortex/opencode; printf %s ${quote(openCodePlugin)} > ~/.cortex/opencode/index.js
  mkdir -p ~/.cortex/command; printf %s ${quote(packages)} > ~/.cortex/command/package.json
  printf %s ${quote(chat)} > ~/.cortex/command/chat.tsx
  printf %s ${quote(cortex)} > ~/.cortex/command/cortex.ts; chmod 755 ~/.cortex/command/cortex.ts
  ${removeLink}
  if [ ! -e ~/.local/bin/cortex ]; then ln -sf ~/.cortex/command/cortex.ts ~/.local/bin/cortex; fi`;
