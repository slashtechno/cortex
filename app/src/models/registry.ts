import { loadConfig } from "../config/load.ts";
import type { ProviderConfig } from "../config/types.ts";

export type { ProviderKind } from "../config/types.ts";

export interface ProviderEntry extends ProviderConfig {
  id: string;
}

export async function listProviders(): Promise<ProviderEntry[]> {
  const cfg = await loadConfig();
  return Object.entries(cfg.providers ?? {}).map(([id, p]) => ({ id, ...p }));
}
