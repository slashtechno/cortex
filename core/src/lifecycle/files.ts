// What the Files screen may change: upload, new folder, move (rename) and copy, each kept inside a project's own folders.
import { posix } from "node:path";
import type { Store } from "../store/index.ts";
import type { Box } from "../ports/box.ts";
import { confine, isTaskDir, parts, Refused } from "./paths.ts";

const OWNED = "A project, shared or task folder goes with its project or task.";

export function createFiles(o: { store: Store; box: Box; exclusive: <T>(f: () => Promise<T>) => Promise<T>; fileChanged: (path: string) => void }) {
  const { store, box } = o;

  /** A path something may be written to: inside shared/, a task's folder or another folder of an existing project. */
  function target(path: string): string {
    const p = confine(path);
    const { slug, rest } = parts(p);
    if (!slug || !store.projects().some((x) => x.slug === slug)) throw new Refused("Choose a folder inside a project.");
    if (rest.length < 2) throw new Refused("Choose a folder inside shared or a task.");
    if (isTaskDir(rest[0]!) && !store.task(rest[0]!)) throw new Refused("That task no longer exists.");
    if (rest.some((n) => n.startsWith(".") && n.endsWith(".part"))) throw new Refused("That name is reserved.");
    return p;
  }

  /** A path that may be moved or copied: never a project, shared or task folder itself. */
  function movable(path: string): string {
    const p = confine(path);
    const { slug, rest } = parts(p);
    if (!slug || rest.length === 0 || (rest.length === 1 && (isTaskDir(rest[0]!) || rest[0] === "shared"))) throw new Refused(OWNED);
    return p;
  }

  return {
    /** Streams a file into the box; nothing is held in core. */
    async uploadFile(path: string, body: ReadableStream<Uint8Array>, overwrite: boolean) {
      const r = await box.put(target(path), body, { overwrite });
      o.fileChanged(r.path);
      return r;
    },

    makeFolder: (path: string) =>
      o.exclusive(async () => {
        const p = target(path);
        if (
          await box.fs({ op: "stat", cwd: ".", path: p }).then(
            () => true,
            () => false,
          )
        )
          throw new Refused(`${posix.basename(p)} already exists there.`);
        const r = await box.fs({ op: "mkdir", cwd: ".", path: p });
        o.fileChanged(p);
        return r;
      }),

    moveFile: (from: string, to: string) =>
      o.exclusive(async () => {
        const r = await box.fs({ op: "move", cwd: ".", from: movable(from), to: target(to) });
        o.fileChanged(r.from);
        o.fileChanged(r.to);
        return r;
      }),

    copyFile: (from: string, to: string) =>
      o.exclusive(async () => {
        const r = await box.fs({ op: "copy", cwd: ".", from: movable(from), to: target(to) });
        o.fileChanged(r.to);
        return r;
      }),
  };
}
