// Flat TOML config, carried forward as-is from the old system: repo-root
// config.toml ships defaults, data/config.toml (gitignored) holds runtime
// overrides, shallow-merged per top-level section. Human-editable,
// git-diffable — deliberately not in SQLite (see plan's storage section).

import { parse, stringify } from "smol-toml";
import { readFile, writeFile, rename, mkdir } from "node:fs/promises";
import { dirname } from "node:path";

export interface ClassifierConfig {
  name?: string;
  base_url?: string;
  timeout_s?: number;
}

export interface CortexConfig {
  model?: { provider?: string; name?: string; base_url?: string };
  classifier?: ClassifierConfig;
  // Lives under the [auth] table in config.toml/data/config.toml (see the
  // comment above default_mode there) — not a top-level key.
  auth?: { session_ttl_minutes?: number; default_mode?: "basic" | "ask" | "dangerous" };
  [section: string]: unknown;
}

const REPO_CONFIG_PATH = process.env.CORTEX_CONFIG_PATH ?? "config.toml";
const OVERRIDE_CONFIG_PATH = process.env.CORTEX_CONFIG_OVERRIDE_PATH ?? "data/config.toml";

async function readTomlIfExists(path: string): Promise<Record<string, unknown>> {
  try {
    const text = await readFile(path, "utf-8");
    return parse(text) as Record<string, unknown>;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw err;
  }
}

let cached: CortexConfig | null = null;

export async function loadConfig(): Promise<CortexConfig> {
  if (cached) return cached;
  const base = await readTomlIfExists(REPO_CONFIG_PATH);
  const override = await readTomlIfExists(OVERRIDE_CONFIG_PATH);

  const merged: Record<string, unknown> = { ...base };
  for (const [section, value] of Object.entries(override)) {
    if (typeof value === "object" && value !== null && typeof merged[section] === "object") {
      merged[section] = { ...(merged[section] as object), ...(value as object) };
    } else {
      merged[section] = value;
    }
  }

  cached = merged as CortexConfig;
  return cached;
}

// Writes to the override file only (repo-root config.toml ships defaults and
// isn't meant to be touched at runtime — see this file's header comment).
// Shallow-merges into whatever's already there so a partial update (e.g.
// just default_mode) doesn't clobber other override sections.
export async function updateConfigOverride(patch: Record<string, unknown>): Promise<CortexConfig> {
  const existing = await readTomlIfExists(OVERRIDE_CONFIG_PATH);
  const merged: Record<string, unknown> = { ...existing };
  for (const [section, value] of Object.entries(patch)) {
    if (typeof value === "object" && value !== null && typeof merged[section] === "object") {
      merged[section] = { ...(merged[section] as object), ...(value as object) };
    } else {
      merged[section] = value;
    }
  }

  await mkdir(dirname(OVERRIDE_CONFIG_PATH), { recursive: true });
  const tmp = `${OVERRIDE_CONFIG_PATH}.tmp`;
  await writeFile(tmp, stringify(merged));
  await rename(tmp, OVERRIDE_CONFIG_PATH);

  cached = null; // next loadConfig() re-reads and re-merges with the base file
  return loadConfig();
}
