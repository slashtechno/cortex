// The files of a box, over the box's connection.
import { posix } from "node:path";
import type { SFTPWrapper } from "ssh2";
import type { Connection } from "./connection.ts";

export type Entry = { name: string; folder: boolean; size: number; modified: number };

const home = "/home/dev";

/** Turns "~/notes" or "notes" into the full path. Any path in the box is allowed: the box is the user's. */
export const fullPath = (path: string) => posix.resolve(home, path.replace(/^~(?=\/|$)/, home));

export async function listFolder(box: Connection, path: string): Promise<Entry[]> {
  const sftp = await box.files();
  const entries = await wait<Parameters<Parameters<SFTPWrapper["readdir"]>[1]>[1]>((done) =>
    sftp.readdir(path, done),
  );
  return entries
    .map(({ filename, attrs }) => ({
      name: filename,
      folder: attrs.isDirectory(),
      size: attrs.size,
      modified: attrs.mtime * 1000,
    }))
    .sort((a, b) => Number(b.folder) - Number(a.folder) || a.name.localeCompare(b.name));
}

export async function fileSize(box: Connection, path: string) {
  const sftp = await box.files();
  const stats = await wait<{ size: number; isDirectory(): boolean }>((done) => sftp.stat(path, done));
  if (stats.isDirectory()) throw new Error("That is a folder");
  return stats.size;
}

export const readFile = async (box: Connection, path: string) => (await box.files()).createReadStream(path);

/** Writes beside the file and then swaps it in, so a lost connection never leaves half a file. */
export async function writeFile(box: Connection, path: string, content: Buffer) {
  const sftp = await box.files();
  const partial = `${path}.${crypto.randomUUID().slice(0, 8)}.partial`;
  await makeFolder(box, posix.dirname(path));
  const mode = await wait<{ mode: number }>((done) => sftp.stat(path, done)).then(
    (stats) => stats.mode & 0o777,
    () => 0o644,
  );
  await wait<void>((done) => sftp.writeFile(partial, content, { mode }, done));
  await wait<void>((done) => sftp.ext_openssh_rename(partial, path, done));
}

export const makeFolder = (box: Connection, path: string) => must(box, "mkdir", "-p", "--", path);
export const deletePath = (box: Connection, path: string) => must(box, "rm", "-rf", "--", path);

export async function mustBeFree(box: Connection, path: string) {
  const sftp = await box.files();
  const taken = await wait((done) => sftp.lstat(path, done)).then(
    () => true,
    () => false,
  );
  if (taken) throw new Error("Something with that name is already there");
}

/** Never replaces something that is already there. */
export async function movePath(box: Connection, from: string, to: string) {
  const sftp = await box.files();
  await mustBeFree(box, to);
  await wait<void>((done) => sftp.rename(from, to, done));
}

async function must(box: Connection, ...command: string[]) {
  const { code, err } = await box.run(command.map((word) => `'${word.replaceAll("'", `'\\''`)}'`).join(" "));
  if (code !== 0) throw new Error(err.trim() || "That did not work");
}

type Done<T> = (error: Error | null | undefined, value: T) => void;

function wait<T>(start: (done: Done<T>) => void): Promise<T> {
  return new Promise((resolve, reject) => start((error, value) => (error ? reject(error) : resolve(value))));
}
