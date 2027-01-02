// The files of a box, over the box's connection.

import { posix } from "node:path";
import type { SFTPWrapper, Stats } from "ssh2";
import { home, quote } from "./shell.ts";
import type { OpenBox } from "./ssh.ts";

export type Entry = { name: string; folder: boolean; size: number; modified: number };

/** Turns "~/notes" or "notes" into the full path. Any path in the box is allowed: the box is the user's. */
export const fullPath = (path: string) => posix.resolve(home, path.replace(/^~(?=\/|$)/, home));

export async function listFolder(box: OpenBox, path: string): Promise<Entry[]> {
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

/** Files below a folder with these words in their path. What git ignores is left out. */
export async function findFiles(box: OpenBox, folder: string, words: string): Promise<string[]> {
  const all =
    "git -c core.quotePath=false ls-files -co --exclude-standard 2>/dev/null || find . -maxdepth 6 -type f -not -path '*/.*' -not -path '*/node_modules/*' -printf '%P\\n'";
  const { out } = await box.run(`cd ${quote(folder)} && (${all}) | grep -iF -- ${quote(words)} | head -20`);
  return out.split("\n").filter(Boolean);
}

export async function fileStats(box: OpenBox, path: string) {
  const sftp = await box.files();
  const stats = await wait<Stats>((done) => sftp.stat(path, done));
  if (stats.isDirectory()) throw new Error("That is a folder");
  return { size: stats.size, modified: stats.mtime * 1000 };
}

export const readFile = async (box: OpenBox, path: string) => (await box.files()).createReadStream(path);

/** Writes beside the file and then swaps it in, so a lost connection never leaves half a file. */
export async function writeFile(box: OpenBox, path: string, content: Buffer) {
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

export const makeFolder = (box: OpenBox, path: string) => must(box, "mkdir", "-p", "--", path);
export const deletePath = (box: OpenBox, path: string) => must(box, "rm", "-rf", "--", path);

export async function mustBeFree(box: OpenBox, path: string) {
  const sftp = await box.files();
  const taken = await wait((done) => sftp.lstat(path, done)).then(
    () => true,
    () => false,
  );
  if (taken) throw new Error("Something with that name is already there");
}

/** Never replaces something that is already there. */
export async function movePath(box: OpenBox, from: string, to: string) {
  const sftp = await box.files();
  await mustBeFree(box, to);
  await wait<void>((done) => sftp.rename(from, to, done));
}

async function must(box: OpenBox, ...command: string[]) {
  const { code, err } = await box.run(command.map(quote).join(" "));
  if (code !== 0) throw new Error(err.trim() || "That did not work");
}

type Done<T> = (error: Error | null | undefined, value: T) => void;

function wait<T>(start: (done: Done<T>) => void): Promise<T> {
  return new Promise((resolve, reject) => start((error, value) => (error ? reject(error) : resolve(value))));
}
