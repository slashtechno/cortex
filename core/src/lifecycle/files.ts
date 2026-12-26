// What the Files screen may change: upload, new folder, move (rename) and copy, each kept inside a project's own folders.
import { posix } from "node:path";
import type { OnExists } from "@cortex/shared";
import type { Store } from "../store/index.ts";
import type { Box } from "../ports/box.ts";
import { confine, inApps, isTaskDir, parts, Refused } from "./paths.ts";

export function createFiles(o: { store: Store; box: Box; free: (path: string) => string; exclusive: <T>(f: () => Promise<T>) => Promise<T>; fileChanged: (path: string) => void }) {
  const { store, box } = o;

  /** A path something may be written to: inside an app's folder, or shared/, a task's folder or another folder of an existing project. */
  function target(path: string): string {
    const p = confine(path);
    if (p.split("/").some((n) => n.startsWith(".") && n.endsWith(".part"))) throw new Refused("That name is reserved.");
    if (inApps(p) && p.split("/").length > 2) return p;
    const { slug, rest } = parts(p);
    if (!slug || !store.projects().some((x) => x.slug === slug)) throw new Refused("Choose a folder inside a project or an app.");
    if (rest.length < 2) throw new Refused("Choose a folder inside shared or a task.");
    if (isTaskDir(rest[0]!) && !store.task(rest[0]!)) throw new Refused("That task no longer exists.");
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
