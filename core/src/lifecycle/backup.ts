// Backups: one tar in data/backups/ holding a VACUUM INTO copy of cortex.db, the secrets-key file when the key is in data, the skills and the workspace the box streams.
import { copyFile, mkdir, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { DAY_MS, type BackupKind, type BackupSummary } from "@cortex/shared";
import { stamp, type Store } from "../store/index.ts";

const NAME = /^cortex-(\d{8}-\d{9})-(nightly|manual|pre-restore)\.tar$/;

/** What a backup tar holds, by file name. */
export const BACKUP_FILES = { db: "cortex.db", secretsKey: "secrets-key", skills: "skills.tar", workspace: "workspace.tar.gz", manifest: "manifest.json" } as const;

export type Manifest = { version: string; createdAt: number; kind: BackupKind; secretsKey: boolean };

/** Runs a command, throwing its stderr when it fails. */
export async function run(cmd: string[]) {
  const p = Bun.spawn(cmd, { stdout: "ignore", stderr: "pipe" });
  const code = await p.exited;
  if (code !== 0) throw new Error(`${cmd[0]} failed: ${(await new Response(p.stderr).text()).trim()}`);
}

const parse = (name: string): { kind: BackupKind; createdAt: number } | null => {
  const m = name.match(NAME);
  if (!m) return null;
  const s = m[1]!;
  const iso = `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}T${s.slice(9, 11)}:${s.slice(11, 13)}:${s.slice(13, 15)}.${s.slice(15, 18)}Z`;
  return { kind: m[2] as BackupKind, createdAt: Date.parse(iso) };
};

export type Backups = ReturnType<typeof createBackups>;

export function createBackups(o: {
  /** The workspace as a gzipped tar stream, without skills. */
  archive: () => Promise<ReadableStream<Uint8Array>>;
  dataDir: string;
  skillsDir: string;
  version: string;
  /** The store to copy; restore passes one it opened itself. */
  store: Store;
  now: () => number;
}) {
  const { now } = o;
  const dir = join(o.dataDir, "backups");
  const keyFile = join(o.dataDir, BACKUP_FILES.secretsKey);
  let busy: Promise<BackupSummary> | null = null;

  async function list(): Promise<BackupSummary[]> {
    const names = await readdir(dir).catch(() => [] as string[]);
    const out: BackupSummary[] = [];
    for (const name of names) {
      const p = parse(name);
      if (!p) continue;
      const s = await stat(join(dir, name)).catch(() => null);
      if (s) out.push({ name, kind: p.kind, createdAt: p.createdAt, bytes: s.size });
    }
    return out.sort((a, b) => b.createdAt - a.createdAt);
  }

  async function make(kind: BackupKind): Promise<BackupSummary> {
    const at = now();
    const name = `cortex-${stamp(at)}-${kind}.tar`;
    const tmp = join(dir, `.tmp-${stamp(at)}`);
    await mkdir(tmp, { recursive: true });
    try {
      o.store.snapshotTo(join(tmp, BACKUP_FILES.db));
      // The file exists only while it is the key: a start with CORTEX_SECRETS_KEY removes it.
      const hasKey = existsSync(keyFile);
      if (hasKey) await copyFile(keyFile, join(tmp, BACKUP_FILES.secretsKey));
      if (existsSync(o.skillsDir)) await run(["tar", "-cf", join(tmp, BACKUP_FILES.skills), "-C", o.skillsDir, "."]);
      // Streamed to disk, never held in memory.
      await Bun.write(join(tmp, BACKUP_FILES.workspace), new Response(await o.archive()));
      await writeFile(join(tmp, BACKUP_FILES.manifest), JSON.stringify({ version: o.version, createdAt: at, kind, secretsKey: hasKey } satisfies Manifest, null, 2));
      await run(["tar", "-cf", join(dir, `${name}.part`), "-C", tmp, "."]);
      await rename(join(dir, `${name}.part`), join(dir, name));
    } catch (e) {
      await rm(join(dir, `${name}.part`), { force: true });
      throw e;
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
    const s = await stat(join(dir, name));
    return { name, kind, createdAt: at, bytes: s.size };
  }

  const backups = {
    dir,
    list,
    /** When the newest backup was made, leaving out the copies a restore makes first. */
    lastAt: async () => (await list()).find((b) => b.kind !== "pre-restore")?.createdAt ?? null,
    busy: () => !!busy,
    secretsKeyInData: () => existsSync(keyFile),

    /** One backup at a time; a second request waits for the one running. Records an error on the home row until one succeeds. */
    create(kind: BackupKind): Promise<BackupSummary> {
      busy ??= make(kind)
        .then(
          (b) => (o.store.setHome({ backupError: null }), o.store.changed("backup", b.name), b),
          (e) => {
            o.store.setHome({ backupError: e instanceof Error ? e.message : String(e) });
            o.store.changed("backup", "error");
            throw e;
          },
        )
        .finally(() => (busy = null));
      return busy;
    },

    /** The file for a backup name, or null for anything that is not one. */
    path(name: string): string | null {
      return parse(name) && existsSync(join(dir, name)) ? join(dir, name) : null;
    },

    async remove(name: string): Promise<boolean> {
      const p = backups.path(name);
      if (!p) return false;
      await rm(p, { force: true });
      o.store.changed("backup", name);
      return true;
    },

    /** Once a day by the last backup's time, so a laptop asleep at night still gets one; keeps the newest nightly ones, as many as Settings, Limits says. */
    async nightly(): Promise<BackupSummary | null> {
      const last = await backups.lastAt();
      if (last !== null && now() - last < DAY_MS) return null;
      // Before the copy, so it holds nothing of what was deleted either.
      o.store.tidySearch();
      const b = await backups.create("nightly");
      const nightly = (await list()).filter((x) => x.kind === "nightly");
      for (const x of nightly.slice(o.store.home().backupsKept)) await rm(join(dir, x.name), { force: true });
      return b;
    },
  };
  return backups;
}
