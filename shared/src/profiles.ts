// Model profiles: fixed bundles of limits for models with little room, assigned per model in Settings.
export interface ModelProfile {
  label: string;
  /** Characters of a connection result the model sees; the rest is cut. */
  toolResultChars: number;
  /** Tools one connection_search returns. */
  searchResults: number;
}

export const MODEL_PROFILES = {
  default: { label: "Default", toolResultChars: 20_000, searchResults: 12 },
  small: { label: "Small model", toolResultChars: 6_000, searchResults: 5 },
} as const satisfies Record<string, ModelProfile>;

export type ProfileName = keyof typeof MODEL_PROFILES;
export const PROFILE_NAMES = Object.keys(MODEL_PROFILES) as ProfileName[];
export const isProfileName = (name: string): name is ProfileName => Object.hasOwn(MODEL_PROFILES, name);

/** A model under this many billion parameters gets the small profile unless one is assigned. */
export const SMALL_MODEL_BILLIONS = 10;

export const profileSummary = (p: ModelProfile) => `Connection results are cut at ${p.toolResultChars.toLocaleString("en-US")} characters, and a search returns up to ${p.searchResults} tools.`;
