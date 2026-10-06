// AI-generated session titles — a second consumer of the [classifier] aux model (see
// classifier/auxModel.ts), reused here purely because it's already the app's one "small,
// cheap model" config, not because this has anything to do with risk classification.

import { callAuxModel } from "../classifier/auxModel.ts";
import { getSnapshot } from "../db/events.ts";
import { getSession, setAiTitleIfUnchanged, truncatedTitle } from "../db/sessions.ts";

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

// Runs once a run has ended, so the title call never competes with a live turn on a single-model
// server. Replaces the truncated first-message title only while it is still that title, so a
// rename survives and an already-titled session is left alone.
export async function upgradeTitleAfterRun(sessionId: string): Promise<void> {
  const session = getSession(sessionId);
  if (!session?.title) return;
  const first = getSnapshot(sessionId).find((e) => e.payload.type === "user.message" && (e.payload.source ?? "user") === "user");
  if (!first || first.payload.type !== "user.message") return;
  const seed = first.payload.text.trim() || (first.payload.attachments ?? []).map((a) => a.filename).join(", ");
  if (!seed || session.title !== truncatedTitle(seed)) return;
  const title = await generateSessionTitle(seed);
  if (title) setAiTitleIfUnchanged(sessionId, session.title, title);
}
