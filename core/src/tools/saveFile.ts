// Files between a tool and the task's folder: one it was given is saved under a plain name that is free, one it sends is read.
import { posix } from "node:path";
import { extension, lookup } from "mime-types";
import { BoxError, numbered, MAX_HELD_BYTES, type Box, type GivenFile } from "../ports/box.ts";

// A file system takes 255; the box writes through a longer temporary name, and "(2)" may follow.
const NAME_BYTES = 150;
const ENDING_CHARS = 10;

/** The start of a text that fits in `max` bytes, never half a character; one pass, since the sender picks the length. */
function clipBytes(text: string, max: number): string {
  const bytes = new Uint8Array(max);
  return new TextDecoder().decode(bytes.subarray(0, new TextEncoder().encodeInto(text, bytes).written));
}

/** A name from outside as one plain file name, or "download"; one without an ending gets its type's. */
export function fileName(name: string | null, type = ""): string {
  const plain =
    posix
      .basename((name ?? "").replaceAll("\\", "/"))
      // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is removed
      .replace(/[\x00-\x1f\x7f]/g, "")
      .replace(/^\.+/, "")
      .trim() || "download";
  const ext = posix.extname(plain);
  // A longer one is part of the name, not a type.
  const kept = ext.length <= ENDING_CHARS ? ext : "";
  const ending = kept || (extension(type) ? `.${extension(type)}` : "");
  return clipBytes(plain.slice(0, plain.length - kept.length), NAME_BYTES) + ending;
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

/** Reads files in the workspace for one call, by their paths from the task's folder; `fileBytes` is the most one may be. */
export function givenReader(box: Box, cwd: string, fileBytes: number) {
  let held = 0;
  return async (path: string): Promise<GivenFile> => {
    const f = await box.fs({ op: "stat", cwd, path });
    if (f.type !== "file") throw new Error("it is not a file.");
    if (f.size > fileBytes) throw new Error(`it is larger than ${fileBytes / 1024 ** 2} MB (Settings, Limits).`);
    held += f.size;
    if (held > MAX_HELD_BYTES) throw new Error(`the files are larger than ${MAX_HELD_BYTES / 1_000_000} MB together.`);
    return { name: f.name, type: lookup(f.name) || "application/octet-stream", data: await (await box.raw(f.path)).bytes() };
  };
}
