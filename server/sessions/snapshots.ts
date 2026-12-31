// Copies of a session's folder, kept in the box, so file changes can be shown and undone the same way
// for every agent. Each is a commit in a git folder of Cortex's own: a project's own git is not touched.
import type { Connection } from "../boxes/connection.ts";
import { quote } from "../engines/process.ts";

const store = "/home/dev/.cortex/snapshots";

// Folders a program can make again. The project's own .gitignore counts too.
const skipped = ["node_modules", ".venv", "venv", "__pycache__", "target", ".next", "dist"];

/** Runs git with the session's own store. $git add -A first makes it know the folder as it is now. */
async function git(box: Connection, sessionId: string, folder: string, script: string) {
  const setup = `
    set -e
    export GIT_DIR=${store}/${sessionId}.git
    [ -d "$GIT_DIR" ] || { git init -q --bare "$GIT_DIR"; git config core.bare false; }
    export GIT_WORK_TREE=${quote(folder)}
    echo ${quote(skipped.join("\n"))} > "$GIT_DIR/info/exclude"
    mkdir -p "$GIT_WORK_TREE"; cd "$GIT_WORK_TREE"
    git add -A`;
  const { code, out, err } = await box.run(`${setup}\n${script}`);
  if (code !== 0) throw new Error(err.trim() || "git failed");
  return out;
}

/** Remembers the folder as it is now, and returns the name to find it by. */
export async function takeSnapshot(box: Connection, sessionId: string, folder: string) {
  const commit = `git -c user.name=Cortex -c user.email=cortex@localhost commit-tree -m snapshot "$(git write-tree)"`;
  const out = await git(
    box,
    sessionId,
    folder,
    `id=$(${commit}); git update-ref refs/snapshots/$id $id; echo $id`,
  );
  return out.trim();
}

/** Puts every file in the folder back as it was, and removes the ones made since. */
export const restoreSnapshot = (box: Connection, sessionId: string, folder: string, snapshot: string) =>
  git(box, sessionId, folder, `git read-tree --reset -u ${quote(snapshot)}`);

/** What changed since a snapshot, in the format of "git diff". */
export const changesSince = (box: Connection, sessionId: string, folder: string, snapshot: string) =>
  git(box, sessionId, folder, `git diff --cached --no-color --no-ext-diff ${quote(snapshot)}`);

export const deleteSnapshots = (box: Connection, sessionId: string) =>
  box.run(`rm -rf ${store}/${quote(sessionId)}.git`);
