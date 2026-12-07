// Capabilities from the fields some OpenAI-compatible servers add to /models (OpenRouter's shape), in Ollama's words.

type Entry = { architecture?: { input_modalities?: unknown }; supported_parameters?: unknown };

const strings = (v: unknown): string[] | null => (Array.isArray(v) && v.every((x) => typeof x === "string") ? (v as string[]) : null);

/** Undefined unless the server reports both input kinds and parameters, so a model is never hidden on a guess. */
export function capabilitiesOf(m: Entry): string[] | undefined {
  const inputs = strings(m.architecture?.input_modalities);
  const params = strings(m.supported_parameters);
  if (!inputs || !params) return undefined;
  return [
    "completion",
    ...(params.includes("tools") ? ["tools"] : []),
    ...(inputs.includes("image") ? ["vision"] : []),
    ...(inputs.includes("audio") ? ["audio"] : []),
    ...(params.includes("reasoning") ? ["thinking"] : []),
  ];
}
