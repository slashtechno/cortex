// What the Files screen may change: upload, new folder, move (rename) and copy, each kept inside the folder of a project, task or app.
import { posix } from "node:path";
import { APPS, TASKS, type OnExists } from "@cortex/shared";
import type { Store } from "../store/index.ts";
import type { Box } from "../ports/box.ts";
import { confine, parts, Refused } from "./paths.ts";

export function createFiles(o: { store: Store; box: Box; free: (path: string) => string; exclusive: <T>(f: () => Promise<T>) => Promise<T>; fileChanged: (path: string) => void }) {
  const { store, box } = o;

  /** A path something may be written to: inside the folder of an app or a task, or shared/ or another folder of a project. */
  function target(path: string): string {
    const p = confine(path);
    if (p.split("/").some((n) => n.startsWith(".") && n.endsWith(".part"))) throw new Refused("That name is reserved.");
    const { root, owner, rest } = parts(p);
    if (!owner || !rest.length) throw new Refused("Choose a folder inside a project, a task or an app.");
    if (root === APPS) return p;
    if (root === TASKS) {
      if (!store.task(owner)) throw new Refused("That task no longer exists.");
      return p;
    }
    if (!store.slugTaken(owner)) throw new Refused("That project no longer exists.");
    if (rest.length < 2) throw new Refused("Choose a folder inside the project, such as shared.");
    return p;
  }

  return {
    /** Streams a file into the box; nothing is held in core. */
    async uploadFile(path: string, body: ReadableStream<Uint8Array>, exists: OnExists) {
      const r = await box.put(target(path), body, exists);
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
        const r = await box.fs({ op: "move", cwd: ".", from: o.free(from), to: target(to) });
        o.fileChanged(r.from);
        o.fileChanged(r.to);
        return r;
      }),

    copyFile: (from: string, to: string) =>
      o.exclusive(async () => {
        const r = await box.fs({ op: "copy", cwd: ".", from: o.free(from), to: target(to) });
        o.fileChanged(r.to);
        return r;
      }),
  };
}
