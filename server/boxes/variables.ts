// The environment variables of a box. They live in the box, in the file Debian has for this, so a copy of the box has them
// too. SSH reads it when something connects, pouch's "box keep" when it starts, and engines/process.ts for each agent.
import type { OpenBox } from "./ssh.ts";

const file = "/etc/environment";

export const readVariables = async (box: OpenBox) => (await box.run(`cat ${file}`)).out;

export async function saveVariables(box: OpenBox, text: string) {
  const wrong = text.split("\n").findIndex((line) => !/^([A-Za-z_]\w*=.*|\s*|#.*)$/.test(line));
  if (wrong >= 0) throw new Error(`Line ${wrong + 1} has to look like NAME=value`); // its text may be secret, and errors are logged
  const { code, err } = await box.run(`sudo tee ${file} > /dev/null`, `${text.trim()}\n`);
  if (code !== 0) throw new Error(err || "Could not save in the box");
}
