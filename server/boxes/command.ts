import { readFileSync } from "node:fs";
import { quote } from "../engines/process.ts";

const read = (name: string) => readFileSync(new URL(name, import.meta.url), "utf8");
const cortex = read("./cortex.sh");
const gpg = read("./gpg.sh");
const browser = read("./browser.sh");

/**
 * Takes out everything Cortex put in a box: agents and their conversations, sign-ins, copies of files for undo,
 * and the command. The folders that sessions worked in are the user's and stay, and so does Chromium.
 */
export const cleanUp = `
  systemctl --user stop 'cortex-????????.service' 'cortex-????????.scope' 2>/dev/null
  tmux -L cortex kill-server 2>/dev/null
  rm -rf ~/.cortex /tmp/cortex-git-*.sock
  if grep -q 'Put here by Cortex' ~/.local/bin/cortex 2>/dev/null; then rm ~/.local/bin/cortex; fi`;

/** Puts Cortex's scripts in a box, but not over another program called cortex. */
export const commandSetup = (port: number, token: string) => `
  umask 077; mkdir -p ~/.cortex ~/.local/bin
  echo 'http://127.0.0.1:${port}/command ${token}' > ~/.cortex/address
  printf %s ${quote(gpg)} > ~/.cortex/gpg; chmod 755 ~/.cortex/gpg
  printf %s ${quote(browser)} > ~/.cortex/browser; chmod 755 ~/.cortex/browser
  f=~/.local/bin/cortex
  if [ ! -e $f ] || grep -q 'Put here by Cortex' $f; then printf %s ${quote(cortex)} > $f; chmod 755 $f; fi`;
