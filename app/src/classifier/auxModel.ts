// Fast, cheap completions on the [classifier] model: risk classification, session titles and the
// continuation judge. Model resolution is models/registry.ts's resolveModel, as for the chat loop.
// A [classifier] with no provider or no name (an empty string clears one) uses the default [model], so
// a single local model serves every role without a second model loading beside it.

import { generateText, tool, type Schema } from "ai";
import type { z } from "zod";
import { loadConfig } from "../config/load.ts";
import { resolveModel } from "../models/registry.ts";

async function resolveAuxModel() {
  const full = await loadConfig();
  const cfg = full.classifier;
  const own = cfg?.provider && cfg.name ? { provider: cfg.provider, name: cfg.name } : undefined;
  const target = own ?? (full.model?.provider && full.model.name ? { provider: full.model.provider, name: full.model.name } : undefined);
  if (!target || !cfg?.timeout_s) {
    throw new Error("[classifier] not configured");
  }
  const { model } = await resolveModel(target.provider, target.name);
  return { model, abortSignal: AbortSignal.timeout(cfg.timeout_s * 1000) };
}

// Throws on failure; each caller picks its own fallback (classify.ts fails closed).
export async function callAuxModel(systemPrompt: string, userPrompt: string): Promise<string> {
  const { model, abortSignal } = await resolveAuxModel();
  // temperature 0: the same input should get the same judgment from a safety gate.
  const { text } = await generateText({ model, system: systemPrompt, prompt: userPrompt, abortSignal, temperature: 0 });
  return text;
}

// Structured output as a forced tool call, not response_format JSON mode, which the classifier
// endpoint does not enforce; tool calling is what the main loop already depends on.
const RESPOND_TOOL = "record_result";

export async function callAuxModelObject<T>(
  systemPrompt: string,
  userPrompt: string,
  schema: z.ZodType<T> | Schema<T>,
  // The run's Stop, on top of the classifier timeout.
  signal?: AbortSignal
): Promise<T> {
  const { model, abortSignal } = await resolveAuxModel();
  const { toolCalls } = await generateText({
    model,
    system: systemPrompt,
    prompt: userPrompt,
    abortSignal: signal ? AbortSignal.any([abortSignal, signal]) : abortSignal,
    temperature: 0,
    tools: { [RESPOND_TOOL]: tool({ inputSchema: schema }) },
    toolChoice: "required",
  });
  const call = toolCalls.find((c) => c.toolName === RESPOND_TOOL);
  if (!call) throw new Error("aux model did not call the result tool");
  return call.input as T;
}
