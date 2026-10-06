// Caps what one tool result adds to model context. Every result is re-sent on every later turn, so
// an oversized one (raw HTML, a long shell log) costs its size times the turns that follow. Over the
// cap, each oversized string is cut to head+tail and the full text is written to the workspace, where
// workspace_read (offset/limit) and workspace_exec (grep) can reach it. Applied before the tool.result
// event is appended, so the durable event is the small version too.
import { mkdir, readdir, rm, rmdir, stat, writeFile } from "node:fs/promises";
import { dirname, join, posix } from "node:path";
import { resolveInWorkspace, SESSIONS_ROOT } from "../sessionData/workspacePaths.ts";
import { confineToDir } from "../lib/confine.ts";
import { scrubText } from "../security/scrubSecrets.ts";

export const DEFAULT_MAX_TOOL_RESULT_CHARS = 24_000;
// Head keeps how a result opens (status lines, first rows); the larger tail keeps how it ended (an error, a total).
const HEAD_FRACTION = 0.3;
export const SPILL_DIR = ".tool-output";
const SPILL_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

const safeSegment = (s: string) => s.replace(/[^A-Za-z0-9_.-]/g, "_");

// Spill files are per session: provider call ids repeat across sessions, and a job's runs share one workspace.
export function spillPath(sessionId: string, callId: string, field?: string): string {
  const id = safeSegment(callId);
  return posix.join(SPILL_DIR, safeSegment(sessionId), field ? `${id}.${safeSegment(field)}.txt` : `${id}.txt`);
}

const SWEEP_INTERVAL_MS = 24 * 60 * 60 * 1000;
let lastSweepAt = 0;

// Removes spill files past retention from every workspace. The sandbox can plant symlinks in its
// workspace, so only real directories and real files are touched; anything else is skipped.
export async function sweepSpills(
  maxAgeMs: number = SPILL_RETENTION_MS,
  now = Date.now(),
  sessionsRoot = SESSIONS_ROOT
): Promise<void> {
  const workspaces = await readdir(sessionsRoot, { withFileTypes: true }).catch(() => []);
  for (const ws of workspaces) {
    if (!ws.isDirectory()) continue;
    // Confined so a symlink planted at .tool-output is never walked.
    const root = await confineToDir(join(sessionsRoot, ws.name), SPILL_DIR).catch(() => null);
    if (root) await sweepSpillDir(root, maxAgeMs, now);
  }
}

async function sweepSpillDir(root: string, maxAgeMs: number, now: number): Promise<void> {
  const sessions = await readdir(root, { withFileTypes: true }).catch(() => []);
  for (const session of sessions) {
    if (!session.isDirectory()) continue;
    const dir = join(root, session.name);
    const files = await readdir(dir, { withFileTypes: true }).catch(() => null);
    if (!files) continue;
    let remaining = 0;
    for (const file of files) {
      if (!file.isFile()) {
        remaining++;
        continue;
      }
      const info = await stat(join(dir, file.name)).catch(() => null);
      if (info && now - info.mtimeMs > maxAgeMs) await rm(join(dir, file.name), { force: true });
      else remaining++;
    }
    if (remaining === 0) await rmdir(dir).catch(() => {});
  }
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

async function spill(sessionId: string, path: string, text: string): Promise<void> {
  const full = await resolveInWorkspace(sessionId, path);
  if (Date.now() - lastSweepAt > SWEEP_INTERVAL_MS) {
    lastSweepAt = Date.now();
    void sweepSpills()
      .catch((err) => console.error("Failed to sweep old tool-output spill files:", err));
  }
  await mkdir(dirname(full), { recursive: true });
  // The agent's shell can read the workspace, so spilled text gets the same vault scrub as durable events.
  await writeFile(full, scrubText(text).text, "utf-8");
}

type StringSlot = { get: () => string; set: (v: string) => void; name: string };

// Every string leaf in the result, named by its full path ("a.text", "rows.0.body") so two
// oversized fields never share a spill file.
function collectStringSlots(value: unknown, path: string, out: StringSlot[], depth = 0): void {
  if (depth > 6) return;
  const containers: [string, unknown][] = Array.isArray(value)
    ? value.map((v, i) => [String(i), v])
    : value && typeof value === "object"
      ? Object.entries(value)
      : [];
  for (const [key, v] of containers) {
    const name = path ? `${path}.${key}` : key;
    const parent = value as Record<string, unknown>;
    if (typeof v === "string") out.push({ name, get: () => parent[key] as string, set: (s) => { parent[key] = s; } });
    else collectStringSlots(v, name, out, depth + 1);
  }
}

// Returns the result to record: unchanged when it fits, otherwise a copy with its oversized
// strings cut and spilled. A result whose size comes from many small values rather than a few big
// strings is spilled whole as JSON instead.
export async function limitToolResult(
  sessionId: string,
  callId: string,
  result: unknown,
  maxChars: number = DEFAULT_MAX_TOOL_RESULT_CHARS
): Promise<unknown> {
  const serialized = typeof result === "string" ? result : JSON.stringify(result);
  if (serialized === undefined || serialized.length <= maxChars) return result;

  if (typeof result === "string") {
    const path = spillPath(sessionId, callId);
    await spill(sessionId, path, result);
    return cutHeadTail(result, maxChars, path);
  }

  const copy = structuredClone(result);
  const slots: StringSlot[] = [];
  collectStringSlots(copy, "", slots);
  slots.sort((a, b) => b.get().length - a.get().length);

  const usedPaths = new Set<string>();
  let excess = serialized.length - maxChars;
  for (const slot of slots) {
    if (excess <= 0) break;
    const text = slot.get();
    // Cutting a small string buys little; everything over the cap is in the big ones.
    if (text.length < 1_000) break;
    // Remove exactly the excess (plus room for the notice), never more than needed.
    const keep = Math.max(500, text.length - excess - 400);
    let path = spillPath(sessionId, callId, slot.name);
    // Sanitizing a field name can map two different names to one file.
    for (let n = 2; usedPaths.has(path); n++) path = spillPath(sessionId, callId, `${slot.name}-${n}`);
    usedPaths.add(path);
    await spill(sessionId, path, text);
    const cut = cutHeadTail(text, keep, path);
    slot.set(cut);
    excess -= text.length - cut.length;
  }
  if (excess <= 0) return copy;

  // Oversize spread across many values: spill the whole JSON and return a preview.
  const path = spillPath(sessionId, callId);
  await spill(sessionId, path, serialized);
  return { truncated: true, preview: cutHeadTail(serialized, maxChars, path), path };
}
