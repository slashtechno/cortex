// Ported from src/cortex/agent/models.py's _VISION_PREFIXES / _supports_vision
// — the prefix list, not the /api/show network-probe fallback that backed it
// (out of scope here; a model that doesn't match falls back to "no vision"
// rather than an extra round trip per model per message). Sourced from
// published multimodal model families, not exhaustive. This is a MODEL
// property, not a provider one (a single provider can serve both vision and
// text-only models), so it can't live on a [providers.<id>] config entry.
const VISION_PREFIXES = [
  "gpt-4o",
  "gpt-4-vision",
  "gpt-4.5",
  "claude-3.5",
  "claude-3",
  "claude-4",
  "gemini-2",
  "gemini-1.5",
  "llava",
  "qwen2-vl",
  "qwen2.5-vl",
  "qwen3-vl",
  "minicpm-v",
  "phi-3-vision",
  "phi-4-vision",
  "pixtral",
  "cogvlm",
  "internvl",
  "deepseek-vl",
  "idefics",
  "fuyu",
  "paligemma",
];

export function supportsVision(model: string): boolean {
  const m = (model ?? "").toLowerCase();
  return VISION_PREFIXES.some((p) => m.startsWith(p));
}
