// Throwaway smoke test — confirms resolveModel's custom-fetch bypass (registry.ts's
// ollamaThinkLevelFetch) actually rewrites the outgoing request's `think` field from the
// package-forced boolean back to the real effort string, AND that Ollama's response actually
// differs by level (not just tolerating an unrecognized string as generic "on").
import { resolveModel, buildReasoningProviderOptions } from "../app/src/models/registry.ts";
import { streamText } from "ai";

const modelId = process.argv[2] ?? "deepseek-v4.1-flash";
const prompt = "Solve: a train leaves at 60mph, another at 90mph 30 minutes later on the same route. When does the second catch the first? Show your work.";

async function run(effort: string) {
  const originalFetch = globalThis.fetch;
  let capturedThink: unknown;
  // @ts-expect-error — intentional test-only global override
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    if (typeof init?.body === "string") {
      try {
        const body = JSON.parse(init.body);
        if (body.think !== undefined) capturedThink = body.think;
      } catch {}
    }
    return originalFetch(input, init);
  };

  const { model, kind } = await resolveModel("ollama-cloud", modelId, effort);
  const result = streamText({
    model,
    messages: [{ role: "user", content: prompt }],
    providerOptions: buildReasoningProviderOptions(kind, effort),
  });
  let thinkingChars = 0;
  let textChars = 0;
  for await (const chunk of result.fullStream) {
    if (chunk.type === "reasoning-delta") thinkingChars += chunk.text.length;
    if (chunk.type === "text-delta") textChars += chunk.text.length;
  }
  globalThis.fetch = originalFetch;
  return { effort, capturedThink, thinkingChars, textChars };
}

// deepseek-v4.1-flash's models.dev catalog entry only lists ["high","max"] as valid effort
// values — the levels ChatControls.tsx's picker would actually offer for this model.
const high = await run("high");
console.log(high);
const max = await run("max");
console.log(max);
console.log(
  high.thinkingChars !== max.thinkingChars
    ? `Different reasoning length for "high" (${high.thinkingChars}) vs "max" (${max.thinkingChars}) — consistent with the levels being honored (single sample, not conclusive on its own)`
    : `Same reasoning length for both — inconclusive either way from one sample`
);
