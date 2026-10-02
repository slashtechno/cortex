// The `[classifier]` config — a small, cheap model kept separate from the
// main chat model — backs more than just risk classification now: anything
// that wants a fast/cheap completion (e.g. session title generation) calls
// through here instead of standing up its own provider/fetch plumbing.
//
// Model resolution (provider lookup, api key, wire-protocol dispatch) is
// delegated to models/registry.ts's resolveModel — the same AI SDK
// LanguageModel the main chat loop uses, just pointed at the classifier's
// provider/model instead. No bespoke fetch branching here.

import { generateText, tool, type Schema } from "ai";
import type { z } from "zod";
import { loadConfig } from "../config/load.ts";
import { resolveModel } from "../models/registry.ts";

async function resolveAuxModel() {
  const full = await loadConfig();
  const cfg = full.classifier;
  if (!cfg?.name || !cfg.provider || !cfg.timeout_s) {
    throw new Error("[classifier] not configured");
  }
  const { model } = await resolveModel(cfg.provider, cfg.name);
  return { model, abortSignal: AbortSignal.timeout(cfg.timeout_s * 1000) };
}

// Callers decide their own fallback on failure — this throws rather than
// failing closed, since "closed" only makes sense for the permission-check
// use case (classify.ts), not e.g. title generation.
export async function callAuxModel(systemPrompt: string, userPrompt: string): Promise<string> {
  const { model, abortSignal } = await resolveAuxModel();
  // temperature: 0 — classify.ts's whole value is a consistent judgment on the same input; sampling
  // variance on a borderline case (the same abusive-content input flagging on one call and not the
  // next) is a real defect in a safety gate, not an acceptable "it's just an LLM" shrug.
  const { text } = await generateText({ model, system: systemPrompt, prompt: userPrompt, abortSignal, temperature: 0 });
  return text;
}

// Schema-constrained variant for callers that need structured output (classify.ts) — implemented
// as a forced tool call, not generateObject's response_format JSON mode. Verified empirically
// against the live [classifier] endpoint: response_format: json_schema is silently unenforced
// there (the model free-associates its own JSON shape), while tool-calling is the wire mechanism
// the main chat loop already depends on and hardens (see models/registry.ts's ollama-native
// handling), so it's the one this provider is actually held to reliably.
const RESPOND_TOOL = "record_result";

export async function callAuxModelObject<T>(
  systemPrompt: string,
  userPrompt: string,
  schema: z.ZodType<T> | Schema<T>,
  // A caller's own cancellation (the run's Stop) on top of the classifier timeout.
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
