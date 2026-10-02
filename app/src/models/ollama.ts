// models.dev has no entries for locally pulled Ollama models, so context length comes from Ollama:
//   /api/ps reports the window actually loaded right now (only while the model is loaded).
//   /api/show reports the architectural maximum, which can overstate the real num_ctx.
// Prefer /api/ps; fall back to /api/show, since an overstated budget beats no budget check.
export async function ollamaNativeContextLength(baseUrl: string, modelId: string): Promise<number | null> {
  const apiBase = baseUrl.replace(/\/+$/, "");
  try {
    const res = await fetch(`${apiBase}/ps`, { signal: AbortSignal.timeout(5_000) });
    if (res.ok) {
      const data = (await res.json()) as { models?: { model?: string; name?: string; context_length?: number }[] };
      const loaded = data.models?.find((m) => m.model === modelId || m.name === modelId);
      if (typeof loaded?.context_length === "number") return loaded.context_length;
    }
  } catch {
    // Fall through to /api/show.
  }
  try {
    const res = await fetch(`${apiBase}/show`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: modelId }),
      signal: AbortSignal.timeout(5_000),
    });
    if (res.ok) {
      const data = (await res.json()) as { model_info?: Record<string, unknown> };
      for (const [key, value] of Object.entries(data.model_info ?? {})) {
        if (key.endsWith(".context_length") && typeof value === "number") return value;
      }
    }
  } catch {
    // Undetectable; the caller treats it like a models.dev miss.
  }
  return null;
}
