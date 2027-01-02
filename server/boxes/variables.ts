// The environment variables of a box. They live in the box, in the file Debian has for this, so a copy of the box has them
// too. SSH reads it when something connects, pouch's "box keep" when it starts, and engines/process.ts for each agent.
import { quote, writeTo } from "./shell.ts";
import type { OpenBox } from "./ssh.ts";

const file = "/etc/environment";

export const readVariables = async (box: OpenBox) => (await box.run(`cat ${file}`)).out;

/** What SSH and systemd read the same way. They differ about #, \ and a quote that is not closed. */
const isLine = /^([A-Za-z_]\w*=("[^"#\\]*"|'[^'#\\]*'|[^"'#\\]*)|\s*|#.*)$/;

export async function saveVariables(box: OpenBox, text: string) {
  const wrong = text.split("\n").findIndex((line) => !isLine.test(line));
  if (wrong >= 0)
    throw new Error(
      `Line ${wrong + 1} has to be NAME=value, without # or \\, and with quotes only around the whole value`,
    ); // its text may be secret, and errors are logged
  const { code, err } = await box.run(
    `sudo sh -c ${quote(`umask 022; ${writeTo(file)}`)}`,
    `${text.trim()}\n`,
  );
  if (code !== 0) throw new Error(err || "Could not save in the box");
}
