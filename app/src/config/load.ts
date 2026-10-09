// config.toml (repo root) ships defaults; data/config.toml (gitignored) holds runtime overrides,
// merged shallowly per top-level section.
import { parse, stringify } from "smol-toml";
import { dataPath, repoPath } from "./paths.ts";
import { readIfExists, writeAtomic } from "../lib/atomicFile.ts";
import type { CortexConfig } from "./types.ts";

export * from "./types.ts";

const REPO_CONFIG_PATH = repoPath("config.toml");
const OVERRIDE_CONFIG_PATH = dataPath("config.toml");

async function readTomlIfExists(path: string): Promise<Record<string, unknown>> {
  const text = await readIfExists(path, "utf-8");
  return text === null ? {} : parse(text);
}

// Object-valued sections merge key by key (one level); anything else replaces.
function mergeSections(base: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> {
  const merged = { ...base };
  for (const [section, value] of Object.entries(patch)) {
    if (typeof value === "object" && value !== null && typeof merged[section] === "object") {
      merged[section] = { ...(merged[section] as object), ...(value as object) };
    } else {
      merged[section] = value;
    }
  }
  return merged;
}

let cached: CortexConfig | null = null;

// The config as last loaded, for synchronous readers such as runtime settings. Null before the first load.
export const peekConfig = (): CortexConfig | null => cached;

export async function loadConfig(): Promise<CortexConfig> {
  if (cached) return cached;
  const base = await readTomlIfExists(REPO_CONFIG_PATH);
  const override = await readTomlIfExists(OVERRIDE_CONFIG_PATH);
  cached = mergeSections(base, override) as CortexConfig;
  return cached;
}

// config.toml ships [model].provider/name, so callers need no hardcoded fallback of their own.
export function requireDefaultModel(cfg: CortexConfig): { provider: string; name: string } {
  if (!cfg.model?.provider || !cfg.model?.name) {
    throw new Error("model.provider and model.name must be set in config.toml");
  }
  return { provider: cfg.model.provider, name: cfg.model.name };
}

// Config writes serialize through one queue: concurrent writers once torn-wrote data/config.toml.
// `.then(fn, fn)` keeps the chain alive after a failed write.
let writeQueue: Promise<unknown> = Promise.resolve();
function serializeConfigWrite<T>(fn: () => Promise<T>): Promise<T> {
  const result = writeQueue.then(fn, fn);
  writeQueue = result.then(
    () => undefined,
    () => undefined
  );
  return result;
}

function writeOverrideFile(merged: Record<string, unknown>): Promise<void> {
  return writeAtomic(OVERRIDE_CONFIG_PATH, stringify(merged));
}

// Whether sessions may see each other's chats, session files and the shared/ folder; default on.
export async function crossSessionEnabled(): Promise<boolean> {
  return (await loadConfig()).sessions?.cross_session !== false;
}

// Writes the override file only, shallow-merging into what is already there so a partial update
// (e.g. just [model]) keeps other sections.
export async function updateConfigOverride(patch: Record<string, unknown>): Promise<CortexConfig> {
  return serializeConfigWrite(async () => {
    const existing = await readTomlIfExists(OVERRIDE_CONFIG_PATH);
    await writeOverrideFile(mergeSections(existing, patch));
    cached = null;
    return loadConfig();
  });
}

// Removes one key from a section of the override file. Returns false without writing when the key
// is not in the override (it may exist only in the base config.toml, which this cannot delete).
export async function deleteConfigOverrideKey(section: string, key: string): Promise<boolean> {
  return serializeConfigWrite(async () => {
    const existing = await readTomlIfExists(OVERRIDE_CONFIG_PATH);
    const sectionValue = existing[section];
    if (typeof sectionValue !== "object" || sectionValue === null || !(key in sectionValue)) {
      return false;
    }
    const { [key]: _removed, ...rest } = sectionValue as Record<string, unknown>;
    await writeOverrideFile({ ...existing, [section]: rest });
    cached = null;
    return true;
  });
}
