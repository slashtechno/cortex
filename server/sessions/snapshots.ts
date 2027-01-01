// Copies of a session's folder, kept in the box, so file changes can be shown and undone the same way
// for every agent. Git is only used to show what differs, and a project's own git is not touched.
import { readFileSync } from "node:fs";
import { home, quote } from "../boxes/shell.ts";
import type { OpenBox } from "../boxes/ssh.ts";

const script = readFileSync(new URL("./snapshots.sh", import.meta.url), "utf8");
// One store for each folder, so that sessions which work in the same one share what did not change.
const stores = `${home}/.cortex/snapshots`;

async function run(box: OpenBox, folder: string, action: string) {
  const store = `${stores}/${encodeURIComponent(folder)}`;
  const { code, out, err } = await box.run(`bash -s -- ${quote(store)} ${quote(folder)} ${action}`, script);
  if (code !== 0) throw new Error(err.trim() || "The files could not be copied");
  return out;
}

/** Remembers the folder as it is now, and returns the name to find it by. */
export const takeSnapshot = async (box: OpenBox, sessionId: string, folder: string) =>
  (await run(box, folder, `take ${quote(sessionId)}`)).trim();

/** Puts every file in the folder back as it was, and removes the ones made since. */
export const restoreSnapshot = (box: OpenBox, folder: string, snapshot: string) =>
  run(box, folder, `restore ${quote(snapshot)}`);

/** What changed since a snapshot, in the format of "git diff". */
export const changesSince = (box: OpenBox, folder: string, snapshot: string) =>
  run(box, folder, `changes ${quote(snapshot)}`);

export const deleteSnapshots = (box: OpenBox, sessionId: string) =>
  box.run(`rm -rf ${stores}/*/*-${quote(sessionId)}`);
