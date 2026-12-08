// Restore with the stack down: back up the current state first, then replace the database, the vault key file, the skills and the workspace.
import { copyFile, mkdir, readdir, readFile, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { errorExcerpt } from "@cortex/shared";
import { createStore, stamp } from "../store/index.ts";
import { BACKUP_FILES, createBackups, type Manifest } from "./backup.ts";

export class RestoreRefused extends Error {}

async function run(cmd: string[]) {
  const p = Bun.spawn(cmd, { stdout: "ignore", stderr: "pipe" });
  if ((await p.exited) !== 0) throw new Error(`${cmd.join(" ")} failed: ${errorExcerpt(await new Response(p.stderr).text())}`);
}

/** Empties a folder, keeping the entries named in `keep`. */
async function empty(dir: string, keep: string[] = []) {
  await mkdir(dir, { recursive: true });
  for (const e of await readdir(dir)) if (!keep.includes(e)) await rm(join(dir, e), { recursive: true, force: true });
}

/** The workspace as the box would stream it, read from a local folder. */
const localArchive = (workDir: string) => async () => Bun.spawn(["tar", "-cz", "--exclude", "./skills", "-C", workDir, "."], { stdout: "pipe", stderr: "ignore" }).stdout;

export async function restore(o: { file: string; dataDir: string; skillsDir: string; workDir: string; version: string; now?: () => number }): Promise<{ manifest: Manifest; snapshot: string | null }> {
  const now = o.now ?? Date.now;
  if (!existsSync(o.file)) throw new RestoreRefused(`There is no file at ${o.file}.`);
  const tmp = join(o.dataDir, "backups", `.restore-${stamp(now())}`);
  await mkdir(tmp, { recursive: true });
  try {
    await run(["tar", "-xf", o.file, "-C", tmp]);
    const manifest = JSON.parse(await readFile(join(tmp, BACKUP_FILES.manifest), "utf8").catch(() => "null")) as Manifest | null;
    if (!manifest || !existsSync(join(tmp, BACKUP_FILES.db))) throw new RestoreRefused(`${o.file} is not a Cortex backup.`);
    if (Bun.semver.order(manifest.version, o.version) > 0) throw new RestoreRefused(`The backup is from Cortex ${manifest.version}, newer than this one (${o.version}). Restore it with that version.`);

    // The current state first, so a restore can itself be undone; opening the store also proves core is stopped.
    let snapshot: string | null = null;
    const dbPath = join(o.dataDir, "cortex.db");
    if (existsSync(dbPath)) {
      const store = createStore(dbPath);
      try {
        const b = createBackups({ snapshot: store.snapshotTo, archive: localArchive(o.workDir), dataDir: o.dataDir, skillsDir: o.skillsDir, version: o.version, now });
        snapshot = (await b.create("pre-restore")).name;
      } finally {
        store.close();
      }
    }

    await rm(dbPath, { force: true });
    await rm(`${dbPath}-journal`, { force: true });
    await copyFile(join(tmp, BACKUP_FILES.db), dbPath);
    if (manifest.vaultKey) await copyFile(join(tmp, BACKUP_FILES.vaultKey), join(o.dataDir, "vault-password"));
    if (existsSync(join(tmp, BACKUP_FILES.skills))) {
      await empty(o.skillsDir);
      await run(["tar", "-xf", join(tmp, BACKUP_FILES.skills), "-C", o.skillsDir]);
    }
    // Under `bun run dev` the skills folder sits inside the workspace; it was restored above.
    await empty(o.workDir, ["skills"]);
    await run(["tar", "-xzf", join(tmp, BACKUP_FILES.workspace), "-C", o.workDir]);
    return { manifest, snapshot };
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}
