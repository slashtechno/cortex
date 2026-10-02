// Caps what a single tool result contributes to model context. Every tool result is re-sent on
// every later turn of the run, so one oversized result (a raw HTML page, a long shell log) costs
// its size times the number of turns that follow — the dominant context cost in long runs. Over
// the cap, each oversized string inside the result is cut to head+tail, and the full text is
// written to the workspace (reachable by workspace_read's offset/limit and workspace_exec's grep)
// so nothing is lost, just moved out of the per-turn replay. Applied in loop.ts before the
// tool.result event is appended, so the durable event is the small version too.
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, posix } from "node:path";
import { resolveInWorkspace } from "../tools/workspace.ts";
import { scrubText } from "../security/scrubSecrets.ts";

export const DEFAULT_MAX_TOOL_RESULT_CHARS = 24_000;
// Head keeps whatever a result opens with (status lines, the first rows); the larger tail keeps
// how it ended (an error, a final total), which is the part a shell log is usually read for.
const HEAD_FRACTION = 0.3;
// Workspace is shared scratch — one subdirectory keeps spilled outputs from mixing with files
// the model deliberately created there.
export const SPILL_DIR = ".tool-output";

export function spillPath(callId: string, field?: string): string {
  const safeId = callId.replace(/[^A-Za-z0-9_.-]/g, "_");
  return posix.join(SPILL_DIR, field ? `${safeId}.${field}.txt` : `${safeId}.txt`);
}

function truncateNotice(omitted: number, totalChars: number, totalLines: number, path: string): string {
  return (
    `\n\n[…${omitted.toLocaleString()} characters omitted. Full output (${totalChars.toLocaleString()} chars, ` +
    `${totalLines.toLocaleString()} lines) saved to workspace file "${path}" — read a slice with ` +
    `workspace_read {path, offset, limit} or search it with workspace_exec (grep/head/tail).]\n\n`
  );
}

function cutHeadTail(text: string, keepChars: number, path: string): string {
  const totalLines = text.split("\n").length;
  const headLen = Math.floor(keepChars * HEAD_FRACTION);
  const tailLen = keepChars - headLen;
  const omitted = text.length - headLen - tailLen;
  return text.slice(0, headLen) + truncateNotice(omitted, text.length, totalLines, path) + text.slice(text.length - tailLen);
}

async function spill(path: string, text: string): Promise<void> {
  const full = resolveInWorkspace(path);
  await mkdir(dirname(full), { recursive: true });
  // The workspace is readable from the agent's shell, so the same vault-value scrub appendEvent
  // applies to durable payloads has to apply here — a spilled file must never hold what the event
  // log would have redacted.
  await writeFile(full, scrubText(text).text, "utf-8");
}

type StringSlot = { get: () => string; set: (v: string) => void; name: string };

// Every string leaf in the result, deepest-first so that a field name stays meaningful in the
// spill filename ("body", "stdout", "snapshot") when there's one obvious payload.
function collectStringSlots(value: unknown, name: string, out: StringSlot[], depth = 0): void {
  if (depth > 6) return;
  if (Array.isArray(value)) {
    value.forEach((v, i) => {
      if (typeof v === "string") out.push({ name: `${name}${i}`, get: () => value[i] as string, set: (s) => { value[i] = s; } });
      else collectStringSlots(v, `${name}${i}`, out, depth + 1);
    });
  } else if (value && typeof value === "object") {
    const obj = value as Record<string, unknown>;
    for (const key of Object.keys(obj)) {
      const v = obj[key];
      if (typeof v === "string") out.push({ name: key, get: () => obj[key] as string, set: (s) => { obj[key] = s; } });
      else collectStringSlots(v, key, out, depth + 1);
    }
  }
}

// Returns the result to record: unchanged when it fits, otherwise a copy with its oversized
// strings cut and spilled. A result whose size comes from many small values rather than a few big
// strings is spilled whole as JSON instead.
export async function limitToolResult(
  callId: string,
  result: unknown,
  maxChars: number = DEFAULT_MAX_TOOL_RESULT_CHARS
): Promise<unknown> {
  const serialized = typeof result === "string" ? result : JSON.stringify(result);
  if (serialized === undefined || serialized.length <= maxChars) return result;

  if (typeof result === "string") {
    const path = spillPath(callId);
    await spill(path, result);
    return cutHeadTail(result, maxChars, path);
  }

  const copy = structuredClone(result);
  const slots: StringSlot[] = [];
  collectStringSlots(copy, "", slots);
  slots.sort((a, b) => b.get().length - a.get().length);

  let excess = serialized.length - maxChars;
  for (const slot of slots) {
    if (excess <= 0) break;
    const text = slot.get();
    // Cutting a small string buys little; everything over the cap is in the big ones.
    if (text.length < 1_000) break;
    // Remove exactly the excess (plus room for the notice), never more than needed.
    const keep = Math.max(500, text.length - excess - 400);
    const path = spillPath(callId, slot.name || undefined);
    await spill(path, text);
    const cut = cutHeadTail(text, keep, path);
    slot.set(cut);
    excess -= text.length - cut.length;
  }
  if (excess <= 0) return copy;

  // Oversize spread across many values: spill the whole JSON and hand back a preview.
  const path = spillPath(callId);
  await spill(path, serialized);
  return { truncated: true, preview: cutHeadTail(serialized, maxChars, path), path };
}
