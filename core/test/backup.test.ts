// Backups hold the database copy, the secrets-key file, skills and the workspace; a restore round-trips into a temp folder after backing up what it replaces.
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { resolveBinary } from "dbmate";
import { cleanup, rig, signIn, tempDir } from "./helpers.ts";
import { createStore, Downgrade } from "../src/store/index.ts";
import { createBackups } from "../src/lifecycle/backup.ts";
import { restore } from "../src/lifecycle/restore.ts";
import { openVault } from "../src/vault/index.ts";

const list = (tar: string) =>
  Bun.spawnSync(["tar", "-tf", tar])
    .stdout.toString()
    .split("\n")
    .filter(Boolean)
    .map((f) => f.replace(/^\.\//, ""))
    .filter((f) => f && f !== ".")
    .sort();
const localArchive = (dir: string) => async () => Bun.spawn(["tar", "-cz", "--exclude", "./skills", "-C", dir, "."], { stdout: "pipe" }).stdout;

test("a backup holds cortex.db, the secrets-key file, skills and the workspace, and downloads by name only", async () => {
  await using r = rig([]);
  const call = await signIn(r);
  writeFileSync(join(r.dir, "secrets-key"), "key");
  mkdirSync(join(r.dir, "skills/pdf"), { recursive: true });
  writeFileSync(join(r.dir, "skills/pdf/SKILL.md"), "# pdf");
  const b = (await (await call("POST", "/backups")).json()) as { name: string; kind: string; bytes: number; createdAt: number };
  expect(b.kind).toBe("manual");
  expect(b.name).toMatch(/^cortex-\d{8}-\d{9}-manual\.tar$/);
  expect(list(join(r.dir, "backups", b.name))).toEqual(["cortex.db", "manifest.json", "secrets-key", "skills.tar", "workspace.tar.gz"]);
  const storage = await (await call("GET", "/storage")).json();
  expect(storage).toMatchObject({
    lastBackupAt: b.createdAt,
    backupError: null,
    secretsKeyInData: true,
    backups: [{ name: b.name }],
    volume: { total: 100_000_000_000 },
    workspace: { files: expect.any(Number) },
  });
  const dl = await call("GET", `/backups/${b.name}`);
  expect(dl.headers.get("content-disposition")).toBe(`attachment; filename=${b.name}`);
  expect((await dl.arrayBuffer()).byteLength).toBe(b.bytes);
  expect((await call("GET", `/backups/${encodeURIComponent("../cortex.db")}`)).status).toBe(404);
  expect((await call("DELETE", `/backups/${b.name}`)).status).toBe(204);
});

test("nightly runs once a day by the last backup and keeps the newest seven", async () => {
  const dir = tempDir();
  let at = Date.parse("2026-12-01T03:00:00Z");
  const store = createStore(join(dir, "cortex.db"), () => at);
  // A workspace apart from the data folder, so each backup does not hold the ones before it.
  mkdirSync(join(dir, "work"));
  const b = createBackups({ archive: localArchive(join(dir, "work")), dataDir: dir, skillsDir: join(dir, "none"), version: "0.6.0", store, now: () => at });
  for (let day = 0; day < 9; day++) {
    expect(await b.nightly()).not.toBeNull();
    at += 3_600_000;
    expect(await b.nightly()).toBeNull();
    at += 86_400_000;
  }
  expect((await b.list()).filter((x) => x.kind === "nightly")).toHaveLength(7);
  store.close();
  cleanup(dir);
});

test("restore puts back the database, secrets key, skills and workspace, after backing up what was there", async () => {
  const dir = tempDir();
  const work = join(dir, "work");
  const skills = join(dir, "skills");
  mkdirSync(join(work, "projects/home/shared"), { recursive: true });
  mkdirSync(skills, { recursive: true });
  writeFileSync(join(work, "projects/home/shared/notes.md"), "before");
  writeFileSync(join(skills, "SKILL.md"), "skill before");
  writeFileSync(join(dir, "secrets-key"), "key before");
  const store = createStore(join(dir, "cortex.db"));
  store.createProject({ name: "Research", slug: "research" });
  const projects = store.projects().length;
  const b = createBackups({ archive: localArchive(work), dataDir: dir, skillsDir: skills, version: "0.6.0", store, now: Date.now });
  const made = await b.create("manual");
  store.close();

  // Everything changes after the backup.
  writeFileSync(join(work, "projects/home/shared/notes.md"), "after");
  writeFileSync(join(work, "stray.txt"), "new");
  writeFileSync(join(skills, "SKILL.md"), "skill after");
  writeFileSync(join(dir, "secrets-key"), "key after");
  const changed = createStore(join(dir, "cortex.db"));
  changed.db.run("DELETE FROM projects WHERE id != 'p_home'");
  changed.close();

  const out = await restore({ file: join(dir, "backups", made.name), dataDir: dir, skillsDir: skills, workDir: work, version: "0.6.0" });
  expect(out.snapshot).toMatch(/-pre-restore\.tar$/);
  expect(readFileSync(join(work, "projects/home/shared/notes.md"), "utf8")).toBe("before");
  expect(existsSync(join(work, "stray.txt"))).toBe(false);
  expect(readFileSync(join(skills, "SKILL.md"), "utf8")).toBe("skill before");
  expect(readFileSync(join(dir, "secrets-key"), "utf8")).toBe("key before");
  const back = createStore(join(dir, "cortex.db"));
  expect(back.projects().length).toBe(projects);
  back.close();
  // The state it replaced is itself a backup.
  expect(list(join(dir, "backups", out.snapshot!))).toContain("workspace.tar.gz");
  await expect(restore({ file: join(dir, "backups", made.name), dataDir: dir, skillsDir: skills, workDir: work, version: "0.5.0" })).rejects.toThrow("newer than this one");
  cleanup(dir);
});

test("a backup made under CORTEX_SECRETS_KEY carries no key, its restore removes this folder's own key file, and says what opens it", async () => {
  const dir = tempDir();
  const store = createStore(join(dir, "cortex.db"));
  openVault(store, "the env key", 1000);
  mkdirSync(join(dir, "work"));
  const b = createBackups({ archive: localArchive(join(dir, "work")), dataDir: dir, skillsDir: join(dir, "none"), version: "0.6.0", store, now: Date.now });
  const made = await b.create("manual");
  store.close();
  expect(list(join(dir, "backups", made.name))).not.toContain("secrets-key");
  // A new host's first start left a key file of its own.
  writeFileSync(join(dir, "secrets-key"), "a new host's key");
  const at = (secretsKey?: string) => restore({ file: join(dir, "backups", made.name), dataDir: dir, skillsDir: join(dir, "skills"), workDir: join(dir, "work"), version: "0.6.0", secretsKey });
  expect((await at("the env key")).key).toBe("The backup has no secrets key; CORTEX_SECRETS_KEY opens it.");
  expect(existsSync(join(dir, "secrets-key"))).toBe(false);
  expect((await at("another key")).key).toStartWith("Nothing here opens this backup's saved keys and tokens.");
  cleanup(dir);
});

test("the database is copied before a migration even when the version stayed the same, five copies are kept, and one with a migration this image lacks is refused", () => {
  const dir = tempDir();
  const path = join(dir, "cortex.db");
  const snapshots = join(dir, "backups/snapshots");
  const open = () => createStore(path, Date.now, { version: "0.7.0" }).close();
  open();
  open();
  expect(existsSync(snapshots)).toBe(false);
  mkdirSync(snapshots, { recursive: true });
  for (const n of [1, 2, 3, 4, 5]) writeFileSync(join(snapshots, `pre-0.6.${n}-2026010${n}-000000000.db`), "");
  const migrations = join(import.meta.dir, "../src/store/migrations");
  const down = Bun.spawnSync([resolveBinary(), "--migrations-dir", migrations, "--no-dump-schema", "down"], { env: { ...process.env, DATABASE_URL: `sqlite:${path}` } });
  expect(down.success).toBe(true);
  open();
  const kept = readdirSync(snapshots).sort();
  expect(kept).toHaveLength(5);
  expect(kept).not.toContain("pre-0.6.1-20260101-000000000.db");
  expect(kept.at(-1)).toStartWith("pre-0.7.0-");
  const newer = new Database(path);
  newer.run("INSERT INTO schema_migrations (version) VALUES ('99990101000000')");
  newer.close();
  expect(open).toThrow(Downgrade);
  cleanup(dir);
});
