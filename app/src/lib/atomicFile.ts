import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

/** Returns the file's contents, or null when it does not exist. */
export function readIfExists(path: string): Promise<Buffer | null>;
export function readIfExists(path: string, encoding: BufferEncoding): Promise<string | null>;
export async function readIfExists(path: string, encoding?: BufferEncoding): Promise<Buffer | string | null> {
  try {
    return encoding ? await readFile(path, encoding) : await readFile(path);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

let tmpCounter = 0;

/** Writes via a unique temp file and rename, so a crash or concurrent writer never leaves a partial file. */
export async function writeAtomic(path: string, data: string | Uint8Array, opts: { mode?: number } = {}): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.tmp.${process.pid}.${++tmpCounter}`;
  try {
    await writeFile(tmp, data, opts.mode === undefined ? undefined : { mode: opts.mode });
    await rename(tmp, path);
  } catch (err) {
    await rm(tmp, { force: true });
    throw err;
  }
}
