import { readFileSync } from "node:fs";

const script = readFileSync(new URL("./cortex.sh", import.meta.url), "utf8");

/**
 * Takes out everything Cortex put in a box: agents and their conversations, sign-ins, copies of files for undo,
 * and the command. The folders that sessions worked in are the user's and stay.
 */
export const cleanUp = `
  systemctl --user stop 'cortex-????????.service' 'cortex-????????.scope' 2>/dev/null
  rm -rf ~/.cortex /tmp/cortex-git-*.sock
  if grep -q 'Put here by Cortex' ~/.local/bin/cortex 2>/dev/null; then rm ~/.local/bin/cortex; fi`;

/** Puts the command in a box, unless the user has another program of that name. */
export const commandSetup = (port: number, token: string) => ({
  input: script,
  command: `
    umask 077; mkdir -p ~/.cortex ~/.local/bin
    echo 'http://127.0.0.1:${port}/command ${token}' > ~/.cortex/address
    f=~/.local/bin/cortex; new=$(cat)
    if [ ! -e $f ] || grep -q 'Put here by Cortex' $f; then echo "$new" > $f; chmod 755 $f; fi`,
});
