// Saving a file a tool was given into the task's folder, under a plain name that is free.
import { posix } from "node:path";
import { extension } from "mime-types";
import { BoxError, numbered, type Box } from "../ports/box.ts";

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
