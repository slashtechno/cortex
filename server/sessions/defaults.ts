// What a new session starts with: what the user picks, or else the box's own default, or else the one in Settings.
// A session keeps what it started with, so changing a default does not reach into work that goes on.

/** A model, whose it is, and for an agent that has modes of its own, which of them. */
export type ModelChoice = { account_id: string; model: string; agent_mode?: string | null };

export type Defaults = {
  model?: ModelChoice;
  mode?: "strict" | "auto";
};

export const startWith = (settings: Defaults, box: Defaults = {}) => ({
  model: box.model ?? settings.model ?? null,
  mode: box.mode ?? settings.mode ?? ("auto" as const),
});
