import { join, resolve } from "node:path";
import { db } from "../db/client.ts";
import { hashDirectory } from "./hash.ts";
import { skillContext } from "./context.ts";
import { assertSafeSkillName } from "./safeName.ts";
import type { ToolDef } from "../run/loop.ts";

const ACTIVE_DIR = process.env.CORTEX_SKILLS_ACTIVE_DIR ?? "data/skills";

export interface SkillModule {
  TOOLS: ToolDef[];
  REQUIRES?: { secrets?: string[] };
}

// Bun caches ES module imports by resolved URL, which would silently serve a
// stale module on re-approval/re-load within one process. A cache-busting
// query param forces a fresh evaluation each call — correctness over import
// caching here, since skill loading isn't a hot path.
export async function importSkillModule(dir: string): Promise<SkillModule> {
  const entry = resolve(join(dir, "index.ts"));
  const mod = await import(`${entry}?t=${Date.now()}-${Math.random()}`);
  if (!Array.isArray(mod.TOOLS)) throw new Error(`Skill at ${dir} does not export TOOLS`);
  return mod as SkillModule;
}

interface SkillRow {
  name: string;
  status: string;
  dir_hash: string;
  required_secrets: string;
}

// Load-time integrity check: does this approved skill's ON-DISK content
// still match the tree hash recorded at approval time? A hand-edit after
// approval fails this and the skill is refused, never silently loaded with
// stale trust. Separate call site from modes.ts's capability gating on
// purpose — see permissions/skillIntegrity.ts's docstring.
export async function loadSkill(name: string): Promise<ToolDef[]> {
  assertSafeSkillName(name);
  const row = db
    .query<SkillRow, [string]>("SELECT * FROM skills WHERE name = ? AND status = 'approved'")
    .get(name);
  if (!row) throw new Error(`Skill "${name}" is not approved`);

  const dir = join(ACTIVE_DIR, name);
  const liveHash = await hashDirectory(dir);
  if (liveHash !== row.dir_hash) {
    throw new Error(
      `Skill "${name}" failed integrity check — on-disk content doesn't match the hash recorded at approval. Refusing to load.`
    );
  }

  const requiredSecrets: string[] = JSON.parse(row.required_secrets);
  const mod = await importSkillModule(dir);

  // Wrap each tool's execute() to run inside this skill's AsyncLocalStorage
  // context, so getSecret() calls inside the skill's own code resolve
  // "which skill is this" without the skill having to pass its own name.
  return mod.TOOLS.map((tool) => ({
    ...tool,
    execute: (args: unknown) =>
      skillContext.run({ name, requiredSecrets }, () => tool.execute(args)),
  }));
}

export async function loadAllApprovedSkills(): Promise<ToolDef[]> {
  const rows = db.query<SkillRow, []>("SELECT * FROM skills WHERE status = 'approved'").all();
  const all: ToolDef[] = [];
  for (const row of rows) {
    all.push(...(await loadSkill(row.name)));
  }
  return all;
}
