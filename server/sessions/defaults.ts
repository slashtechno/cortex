// What a new session starts with: what the user picks, or else the box's own default, or else the one in Settings.
// A session keeps what it started with, so changing a default does not reach into work that goes on.

export type Defaults = {
  model?: { account_id: string; model: string };
  mode?: "strict" | "auto";
};

export const startWith = (settings: Defaults, box: Defaults = {}) => ({
  model: box.model ?? settings.model ?? null,
  mode: box.mode ?? settings.mode ?? ("auto" as const),
});
