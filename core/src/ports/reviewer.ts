// The reviewer port: a decision model's judgment of one call in Auto mode.
import type { ProviderConfig } from "./model.ts";

/** What the reviewer reads: the tool, the command or arguments, and secret names. Never tool output or secret values. */
/** `folder` is the task's working folder, relative to the workspace root, so the reviewer can tell what lies outside it. */
export type ReviewCall = { tool: string; kind: "shell" | "connection" | "browser"; summary: string; args: Record<string, unknown>; secrets: string[]; folder?: string };

/** `caution`: the call should ask. Every failure is caution, with the reason saying what failed. */
export type Review = { caution: boolean; reason: string; scores?: Record<string, number> };

export interface Reviewer {
  review(call: ReviewCall, signal: AbortSignal): Promise<Review>;
}

export type ReviewerFactory = (p: ProviderConfig, model: string) => Reviewer;
