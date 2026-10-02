import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { db } from "../db/client.ts";
import { hashDirectory } from "./hash.ts";
import { skillContext } from "./context.ts";
import { assertSafeSkillName } from "./safeName.ts";
import type { ToolDef } from "../run/toolDef.ts";
import { ACTIVE_DIR } from "./paths.ts";

export interface SkillModule {
  TOOLS: ToolDef[];
  // secrets: the skill can't function without these — getSecret() throws if unset.
  // optionalSecrets: the skill should degrade gracefully without these — read via getOptionalSecret().
  // hosts: the author's claim about which hosts the code talks to; shown on the review card, not enforced.
  REQUIRES?: { secrets?: string[]; optionalSecrets?: string[]; hosts?: string[] };
}

// Bun caches imports by URL. `cacheKey` (the approved dir_hash) makes repeat loads of unchanged
// content share one module; without it, each call evaluates a fresh copy (validation of unsaved content).
export async function importSkillModule(dir: string, cacheKey?: string): Promise<SkillModule> {
  const entry = resolve(join(dir, "index.ts"));
  const mod = await import(`${entry}?v=${cacheKey ?? `${Date.now()}-${Math.random()}`}`);
  if (!Array.isArray(mod.TOOLS)) throw new Error(`Skill at ${dir} does not export TOOLS`);
  return mod as SkillModule;
}

interface SkillRow {
  name: string;
  status: string;
  dir_hash: string;
  required_secrets: string;
  optional_secrets: string;
}

// Refuses a skill whose on-disk tree no longer matches the hash recorded at approval.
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
  const optionalSecrets: string[] = JSON.parse(row.optional_secrets);
  const mod = await importSkillModule(dir, row.dir_hash);
  const hasNotes = await readFile(join(dir, "SKILL.md"), "utf8").then(
    () => true,
    () => false
  );

  // execute() runs inside the skill's AsyncLocalStorage context so getSecret() knows the caller.
  // With a SKILL.md, the description points at read_skill_notes so the notes load only on demand.
  return mod.TOOLS.map((tool) => ({
    ...tool,
    description: hasNotes
      ? `${tool.description} For usage notes on this skill, call read_skill_notes({ name: ${JSON.stringify(name)} }).`
      : tool.description,
    execute: (args: unknown) =>
      skillContext.run({ name, requiredSecrets, optionalSecrets }, () => tool.execute(args)),
  }));
}

export interface SkillToolLoadResult {
  name: string;
  tools: ToolDef[];
}

// Grouped by skill so callers can label each tool with its source. One skill failing to load
// (stale hash, broken schema) is logged and skipped rather than voiding every other skill.
export async function loadAllApprovedSkills(): Promise<SkillToolLoadResult[]> {
  const rows = db.query<SkillRow, []>("SELECT * FROM skills WHERE status = 'approved'").all();
  const all: SkillToolLoadResult[] = [];
  for (const row of rows) {
    try {
      all.push({ name: row.name, tools: await loadSkill(row.name) });
    } catch (err) {
      console.error(`Skipping skill "${row.name}" — failed to load:`, err);
    }
  }
  return all;
}
