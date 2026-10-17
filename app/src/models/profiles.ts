// Which profile a model runs with: one assigned in Settings, else small for a small Ollama model, else default.
import { isOllamaKind, isProfileName, MODEL_PROFILES, SMALL_MODEL_BILLIONS, type ModelProfile, type ProfileName } from "@cortex/shared";
import { loadConfig, updateConfigOverride } from "../config/load.ts";
import { providerKind } from "../config/types.ts";
import { ollamaModelFacts } from "./ollama.ts";
import { resolveApiKey } from "./resolveApiKey.ts";

export type ProfileSource = "assigned" | "detected" | "default";
export interface ResolvedProfile {
  name: ProfileName;
  profile: ModelProfile;
  source: ProfileSource;
}

// A pulled model's size does not change, so a successful reading is kept, also one that gives no size; failures are retried.
const sizeCache = new Map<string, number | null>();

export function forgetProfileSizes(providerId: string): void {
  for (const key of sizeCache.keys()) if (key.startsWith(`${providerId}\n`)) sizeCache.delete(key);
}

async function parameterBillions(providerId: string, modelId: string): Promise<number | null> {
  const key = `${providerId}\n${modelId}`;
  const cached = sizeCache.get(key);
  if (cached !== undefined) return cached;
  const cfg = (await loadConfig()).providers?.[providerId];
  if (!cfg || !isOllamaKind(providerKind(providerId, cfg))) return null;
  const facts = await ollamaModelFacts(cfg.base_url, modelId, await resolveApiKey(cfg.api_key_secret));
  if (!facts) return null;
  sizeCache.set(key, facts.parameterBillions);
  return facts.parameterBillions;
}

const resolved = (name: ProfileName, source: ProfileSource): ResolvedProfile => ({ name, profile: MODEL_PROFILES[name], source });

/** An assignment naming a profile this version no longer has is ignored, like none. */
export async function assignedProfile(providerId: string, modelId: string): Promise<ProfileName | null> {
  const name = (await loadConfig()).providers?.[providerId]?.model_profiles?.[modelId];
  return name !== undefined && isProfileName(name) ? name : null;
}

export async function resolveProfile(providerId: string, modelId: string): Promise<ResolvedProfile> {
  const assigned = await assignedProfile(providerId, modelId);
  if (assigned) return resolved(assigned, "assigned");
  const size = await parameterBillions(providerId, modelId);
  if (size !== null && size < SMALL_MODEL_BILLIONS) return resolved("small", "detected");
  return resolved("default", "default");
}

/** Assigns a profile to a model, or clears the assignment with null. The provider's other fields are written back unchanged. */
export async function setModelProfile(providerId: string, modelId: string, profile: ProfileName | null): Promise<void> {
  const provider = (await loadConfig()).providers?.[providerId];
  if (!provider) throw new Error(`No provider "${providerId}".`);
  const { [modelId]: _removed, ...others } = provider.model_profiles ?? {};
  const model_profiles = profile ? { ...others, [modelId]: profile } : others;
  const { model_profiles: _old, ...rest } = provider;
  await updateConfigOverride({ providers: { [providerId]: Object.keys(model_profiles).length ? { ...rest, model_profiles } : rest } });
}
