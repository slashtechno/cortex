// Copies of a session's folder, kept in the box, so file changes can be shown and undone the same way
// for every agent. Git does the work, in a store of Cortex's own: a project's own git is not touched.
import { readFileSync } from "node:fs";
import type { Connection } from "../boxes/connection.ts";
import { quote } from "../engines/process.ts";

const script = readFileSync(new URL("./snapshots.sh", import.meta.url), "utf8");
const storeOf = (sessionId: string) => quote(`/home/dev/.cortex/snapshots/${sessionId}.git`);

async function run(box: Connection, sessionId: string, folder: string, action: string) {
  const { code, out, err } = await box.run(
    `bash -s -- ${storeOf(sessionId)} ${quote(folder)} ${action}`,
    script,
  );
  if (code !== 0) throw new Error(err.trim() || "git failed");
  return out;
}

/** Remembers the folder as it is now, and returns the name to find it by. */
export const takeSnapshot = async (box: Connection, sessionId: string, folder: string) =>
  (await run(box, sessionId, folder, "take")).trim();

/** Puts every file in the folder back as it was, and removes the ones made since. */
export const restoreSnapshot = (box: Connection, sessionId: string, folder: string, snapshot: string) =>
  run(box, sessionId, folder, `restore ${quote(snapshot)}`);

/** What changed since a snapshot, in the format of "git diff". */
export const changesSince = (box: Connection, sessionId: string, folder: string, snapshot: string) =>
  run(box, sessionId, folder, `changes ${quote(snapshot)}`);

export const deleteSnapshots = (box: Connection, sessionId: string) =>
  box.run(`rm -rf ${storeOf(sessionId)}`);
