// Files between a tool and the task's folder: one it was given is saved under a plain name that is free, one it sends is read.
import { posix } from "node:path";
import { extension, lookup } from "mime-types";
import { BoxError, numbered, type Box, type GivenFile } from "../ports/box.ts";

/** A name from outside as one plain file name, or "download"; one without an ending gets its type's. */
export function fileName(name: string | null, type = ""): string {
  const plain =
    posix
      .basename((name ?? "").replaceAll("\\", "/"))
      // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is removed
      .replace(/[\x00-\x1f\x7f]/g, "")
      .replace(/^\.+/, "")
      .trim() || "download";
  const ending = posix.extname(plain) ? false : extension(type);
  return ending ? `${plain}.${ending}` : plain;
}

/** Saves under the first free name: "report.pdf", then "report (2).pdf" and on. */
export async function saveFree(box: Box, dir: string, name: string, file: Blob) {
  for (let n = 1; ; n++) {
    try {
      return await box.put(numbered(posix.join(dir, name), n), file.stream(), { overwrite: false });
    } catch (e) {
      if (!(e instanceof BoxError && e.code === "exists")) throw e;
    }
  }
}

// The whole file is held in memory; mail servers refuse a message well below this.
const MAX_READ_BYTES = 50_000_000;

/** A file in the workspace, by its path from the task's folder. */
export async function readGiven(box: Box, cwd: string, path: string): Promise<GivenFile> {
  const f = await box.fs({ op: "stat", cwd, path });
  if (f.type !== "file") throw new Error(`${path} is not a file.`);
  if (f.size > MAX_READ_BYTES) throw new Error(`${path} is larger than ${MAX_READ_BYTES / 1_000_000} MB.`);
  return { name: f.name, type: lookup(f.name) || "application/octet-stream", data: await (await box.raw(f.path)).bytes() };
}
