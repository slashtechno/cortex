import { loadConfig, updateConfigOverride, deleteConfigOverrideKey } from "../config/load.ts";
import type { ProviderConfig } from "../config/types.ts";
import { invalidateModelListCache } from "./discovery.ts";

export type { ProviderKind } from "../config/types.ts";

export interface ProviderEntry extends ProviderConfig {
  id: string;
}

export async function listProviders(): Promise<ProviderEntry[]> {
  const cfg = await loadConfig();
  return Object.entries(cfg.providers ?? {}).map(([id, p]) => ({ id, ...p }));
}

export type ProviderInput = Partial<Omit<ProviderConfig, "model_profiles">>;

/** Creates or replaces one provider; its per-model profiles are carried over because the form does not edit them. */
export async function saveProvider(id: string, input: ProviderInput): Promise<void> {
  const apiKeySecret = input.api_key_secret?.trim();
  const modelProfiles = (await loadConfig()).providers?.[id]?.model_profiles;
  await updateConfigOverride({
    providers: {
      [id]: {
        base_url: input.base_url,
        label: input.label,
        // Optional: a server that needs no key names none. Providers never share a secret.
        ...(apiKeySecret ? { api_key_secret: apiKeySecret } : {}),
        ...(input.context_length ? { context_length: input.context_length } : {}),
        kind: input.kind ?? "openai-compatible",
        ...(modelProfiles ? { model_profiles: modelProfiles } : {}),
      },
    },
  });
  invalidateModelListCache(id);
}

/** Removes a provider and every setting that names it, so none dangles. False when there is no such provider. */
export async function removeProvider(id: string): Promise<boolean> {
  if (!(await deleteConfigOverrideKey("providers", id))) return false;
  const cfg = await loadConfig();
  if (cfg.model?.provider === id) {
    await deleteConfigOverrideKey("model", "provider");
    await deleteConfigOverrideKey("model", "name");
  }
  if (cfg.review?.provider === id) await deleteConfigOverrideKey("review", "provider");
  invalidateModelListCache(id);
  return true;
}
