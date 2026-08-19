// AI-generated session titles — a second consumer of the [classifier] aux model (see
// classifier/auxModel.ts), reused here purely because it's already the app's one "small,
// cheap model" config, not because this has anything to do with risk classification.

import { callAuxModel } from "../classifier/auxModel.ts";

const SYSTEM_PROMPT = `Generate a short title (3-6 words, no punctuation at the end, no
quotes around it) for a chat that starts with the following message. Reply with only the
title, nothing else.`;

// Returns null on any failure (unconfigured aux model, timeout, empty response) — callers
// keep whatever title they already have (the synchronous truncated fallback) in that case.
export async function generateSessionTitle(text: string): Promise<string | null> {
  try {
    const raw = await callAuxModel(SYSTEM_PROMPT, text.slice(0, 2000));
    const title = raw.trim().replace(/^["']|["']$/g, "").slice(0, 80);
    return title || null;
  } catch {
    return null;
  }
}
