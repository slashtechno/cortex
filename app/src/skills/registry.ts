import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { db } from "../db/client.ts";
import { hashDirectory } from "./hash.ts";
import { skillContext } from "./context.ts";
import { assertSafeSkillName } from "./safeName.ts";
import type { ToolDef } from "../run/loop.ts";
import { dataPath } from "../config/paths.ts";

const ACTIVE_DIR = dataPath("CORTEX_SKILLS_ACTIVE_DIR", "skills");

export interface SkillModule {
  TOOLS: ToolDef[];
  // secrets: the skill can't function without these — getSecret() throws if unset.
  // optionalSecrets: the skill should degrade gracefully without these — read via getOptionalSecret().
  // hosts: a claim by the skill's AUTHOR about which hosts its code talks to — displayed on the
  // review card, not enforced anywhere at runtime (see TEMP_REFACTOR_DUMP.md section 9.5 item 3;
  // real enforcement is the future Worker-isolation phase, 9.4).
  REQUIRES?: { secrets?: string[]; optionalSecrets?: string[]; hosts?: string[] };
}

// Cache-busting query param forces a fresh evaluation each call — Bun caches ES
// module imports by resolved URL, which would otherwise serve a stale module on
// re-approval within one process.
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
  optional_secrets: string;
}

// Load-time integrity check against the tree hash recorded at approval; a
// hand-edit after approval fails this and the skill is refused. Separate from
// modes.ts's capability gating, which runs at invoke time, not load time.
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
  const mod = await importSkillModule(dir);
  const hasNotes = await readFile(join(dir, "SKILL.md"), "utf8").then(
    () => true,
    () => false
  );

  // Wrap each tool's execute() to run inside this skill's AsyncLocalStorage
  // context, so getSecret() calls inside the skill's own code resolve
  // "which skill is this" without the skill having to pass its own name.
  // Wrap description too, when a SKILL.md exists: that's the always-on
  // "discovery" half of progressive disclosure (every tool's name+description
  // is already sent with every run), pointing at read_skill_notes for the
  // "activation" half — the full SKILL.md body, fetched only when needed.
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

// Grouped by skill, same shape as loadAllMcpTools()'s McpToolLoadResult — lets
// callers (e.g. the Tools page) label each tool with which skill it came from.
//
// One skill's loadSkill() failure (a stale integrity hash after a hand-edit, a broken
// inputSchema) must not blank out every OTHER approved skill for every session — callers
// (tools/index.ts) wrap this whole function in .catch(() => []) as a last resort, which
// previously meant one bad skill silently voided the entire toolset. Isolated here instead,
// with the failure logged so it's at least visible somewhere, not just a run that quietly
// has no tools.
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
