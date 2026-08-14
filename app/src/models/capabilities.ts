import { getModelCapabilities } from "./discovery.ts";

// The single entry point for "does this model accept image input" — every
// caller (messages.ts's attachment rendering, chat.ts's upload rejection,
// the model picker) reads through here. No hardcoded prefix-list fallback:
// a static "known vision models" list goes stale the moment a new model
// ships and is actively misleading once it does (silently wrong instead of
// visibly unknown) — see models/discovery.ts for the real, provider-queried
// detection this depends on. Undetected genuinely means "no vision" here,
// not "guess."
export async function supportsVision(providerId: string, model: string): Promise<boolean> {
  return (await getModelCapabilities(providerId, model)).vision === true;
}
