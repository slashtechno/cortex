// The `[classifier]` config — a small, cheap model kept separate from the
// main chat model — backs more than just risk classification now: anything
// that wants a fast/cheap completion (e.g. session title generation) calls
// through here instead of standing up its own provider/fetch plumbing.

import { loadConfig } from "../config/load.ts";
import { resolveApiKey } from "../models/resolveApiKey.ts";

// Callers decide their own fallback on failure — this throws rather than
// failing closed, since "closed" only makes sense for the permission-check
// use case (classify.ts), not e.g. title generation.
export async function callAuxModel(systemPrompt: string, userPrompt: string): Promise<string> {
  const full = await loadConfig();
  const cfg = full.classifier;
  const provider = cfg?.provider ? full.providers?.[cfg.provider] : undefined;
  if (!cfg?.name || !cfg.provider || !cfg.timeout_s || !provider) {
    throw new Error("[classifier] not configured");
  }
  const baseUrl = provider.base_url.replace(/\/$/, "");
  const timeoutMs = cfg.timeout_s * 1000;
  const kind = provider.kind ?? "openai-compatible";

  const apiKey = await resolveApiKey(provider.api_key_secret);
  const messages = [
    { role: "system", content: systemPrompt },
    { role: "user", content: userPrompt },
  ];

  // A raw fetch, not the AI SDK, so it has to branch on wire protocol itself — same shape as
  // models/registry.ts's resolveModel dispatch, but for a one-shot chat completion instead of
  // a streamed LanguageModel.
  if (kind === "ollama-native") {
    const res = await fetch(`${baseUrl}/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ model: cfg.name, messages, stream: false }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`aux model endpoint returned ${res.status}`);
    const data = (await res.json()) as { message: { content: string } };
    return data.message.content;
  }

  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ model: cfg.name, messages }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`aux model endpoint returned ${res.status}`);
  const data = (await res.json()) as { choices: { message: { content: string } }[] };
  return data.choices[0]!.message.content;
}
