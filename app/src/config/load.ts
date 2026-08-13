// Flat TOML config, carried forward as-is from the old system: repo-root
// config.toml ships defaults, data/config.toml (gitignored) holds runtime
// overrides, shallow-merged per top-level section. Human-editable,
// git-diffable — deliberately not in SQLite (see plan's storage section).

import { parse } from "smol-toml";
import { readFile } from "node:fs/promises";

export interface ClassifierConfig {
  name?: string;
  base_url?: string;
  timeout_s?: number;
}

export interface CortexConfig {
  model?: { provider?: string; name?: string; base_url?: string };
  classifier?: ClassifierConfig;
  default_mode?: "basic" | "ask" | "dangerous";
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
