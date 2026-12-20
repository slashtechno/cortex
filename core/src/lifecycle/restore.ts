// Restore with the stack down: back up the current state first, then replace the database, the secrets-key file, the skills and the workspace.
import { copyFile, mkdir, readdir, readFile, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { createStore, readVaultHeader, stamp } from "../store/index.ts";
import { keyOutcome } from "../vault/index.ts";
import { BACKUP_FILES, createBackups, run, type Manifest } from "./backup.ts";

export class RestoreRefused extends Error {}

const OLD_KEY_FILE = "vault-password";

/** Empties a folder, keeping the entries named in `keep`. */
async function empty(dir: string, keep: string[] = []) {
  await mkdir(dir, { recursive: true });
  for (const e of await readdir(dir)) if (!keep.includes(e)) await rm(join(dir, e), { recursive: true, force: true });
}

/** The workspace as the box would stream it, read from a local folder. */
const localArchive = (workDir: string) => async () => Bun.spawn(["tar", "-cz", "--exclude", "./skills", "-C", workDir, "."], { stdout: "pipe", stderr: "ignore" }).stdout;

export async function restore(o: {
  file: string;
  dataDir: string;
  skillsDir: string;
  workDir: string;
  version: string;
  /** CORTEX_SECRETS_KEY, to say whether it opens the backup. */
  secretsKey?: string | undefined;
  now?: () => number;
}): Promise<{ manifest: Manifest; snapshot: string | null; key: string | null }> {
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
        const b = createBackups({ store, archive: localArchive(o.workDir), dataDir: o.dataDir, skillsDir: o.skillsDir, version: o.version, now });
        snapshot = (await b.create("pre-restore")).name;
      } finally {
        store.close();
      }
    }

    await rm(dbPath, { force: true });
    await rm(`${dbPath}-journal`, { force: true });
    await copyFile(join(tmp, BACKUP_FILES.db), dbPath);
    // The key goes with its backup: one with none must not leave this folder's own file beside it.
    const keyFile = join(o.dataDir, BACKUP_FILES.secretsKey);
    // A backup from before the rename names its key file vault-password.
    const carried = [BACKUP_FILES.secretsKey, OLD_KEY_FILE].map((f) => join(tmp, f)).find((f) => existsSync(f));
    if (carried) await copyFile(carried, keyFile);
    else await rm(keyFile, { force: true });
    const key = keyOutcome(readVaultHeader(dbPath), { env: o.secretsKey, file: carried ? (await readFile(keyFile, "utf8")).trim() : null });
    if (existsSync(join(tmp, BACKUP_FILES.skills))) {
      await empty(o.skillsDir);
      await run(["tar", "-xf", join(tmp, BACKUP_FILES.skills), "-C", o.skillsDir]);
    }
    // Under `bun run dev` the skills folder sits inside the workspace; it was restored above.
    await empty(o.workDir, ["skills"]);
    await run(["tar", "-xzf", join(tmp, BACKUP_FILES.workspace), "-C", o.workDir]);
    return { manifest, snapshot, key };
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}
