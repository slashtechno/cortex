// The reviewer port: a model's judgment of one call in Auto mode.
import type { ProviderConfig } from "./model.ts";

/** What the reviewer reads: the tool, the command or arguments, secret names and the user's own messages. Never tool output, assistant text or secret values. */
/** `folder` is the task's working folder, relative to the workspace root, so the reviewer can tell what lies outside it. */
/** `asked`: the user's latest messages in the task, oldest first, so the call can be judged against what was asked. */
export type ReviewCall = {
  tool: string;
  kind: "shell" | "connection" | "browser";
  summary: string;
  args: Record<string, unknown>;
  secrets: string[];
  folder?: string;
  asked?: string[];
};

/** `caution`: the call should ask. Every failure is caution, with the reason saying what failed. */
export type Review = { caution: boolean; reason: string; scores?: Record<string, number> };

export interface Reviewer {
  review(call: ReviewCall, signal: AbortSignal): Promise<Review>;
}

/** A reviewer over Ollama's decision endpoint, the only kind: a chat model's bare yes or no missed too many dangerous calls on small models. */
export type ReviewerFactory = (p: ProviderConfig, model: string) => Reviewer;

/** What every failure to judge says; it asks. */
export const caution = (why: string): Review => ({ caution: true, reason: `The reviewer could not judge this call (${why}), so it asks.` });
