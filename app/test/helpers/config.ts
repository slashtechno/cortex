// Sets [section] keys in the config override file for one test file and removes them afterwards.
import { afterAll, beforeAll } from "bun:test";

const { updateConfigOverride, deleteConfigOverrideKey } = await import("../../src/config/load.ts");

export function useConfigOverride(section: string, values: Record<string, unknown>) {
  beforeAll(async () => {
    await updateConfigOverride({ [section]: values });
  });
  afterAll(async () => {
    for (const key of Object.keys(values)) await deleteConfigOverrideKey(section, key);
  });
}
