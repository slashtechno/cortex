// Flat TOML config, carried forward as-is from the old system: repo-root
// config.toml ships defaults, data/config.toml (gitignored) holds runtime
// overrides, shallow-merged per top-level section. Human-editable,
// git-diffable — deliberately not in SQLite (see plan's storage section).

import { parse, stringify } from "smol-toml";
import { readFile, writeFile, rename, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { repoPath } from "./paths.ts";

// Despite the name, this backs every "small/cheap auxiliary model call" in the app, not just
// risk classification — see classifier/auxModel.ts's callAuxModel(), used by both
// classifier/classify.ts and sessions/generateTitle.ts. One config section, one model, reused
// for whatever wants a fast/cheap completion rather than the main [model].
export interface ClassifierConfig {
  // References a [providers.<id>] table (see CortexConfig.providers below) — the classifier
  // is just another model call, so it shares a provider's base_url/api_key_secret instead of
  // carrying its own copy that could drift out of sync with it. Independent of [model] on
  // purpose: `name` here can be a smaller/cheaper model than the main agent uses, from the
  // same or a different provider.
  provider?: string;
  name?: string;
  timeout_s?: number;
}

export interface CortexConfig {
  // reasoning_effort: "" (not absent) means "explicitly cleared" via Settings -> Default model --
  // TOML has no null, so an empty string is the sentinel that actually survives a write/reparse
  // round trip (routes/settings.ts's PATCH /config). Readers treat "" the same as unset.
  // timeout_s: bounds a single model call against a connection that's open but never sends a
  // response (no data, so streamText's own maxRetries — which only fires on a REJECTED call —
  // never engages) — same purpose [classifier].timeout_s already serves for the aux model, now
  // applied to the main chat model too (see run/loop.ts). Defaults to 120s when unset.
  model?: { provider?: string; name?: string; max_tokens?: number; reasoning_effort?: string; timeout_s?: number };
  classifier?: ClassifierConfig;
  // default_mode is gone: sessions no longer carry a basic/ask/dangerous mode under the
  // three-tier trust model (permissions/tiers.ts) — there's nothing left to default.
  auth?: { session_ttl_minutes?: number };
  // Minimal stand-in for the first-run screen (plans/2026-09-18_post_refactor.md — not built
  // yet) — surfaced in run/systemPrompt.ts so the model knows who it's talking to. Absent
  // means the system prompt omits the "who you are" section entirely rather than saying so.
  identity?: { name?: string; timezone?: string };
  // Real-browser mode's CDP target — see browser/agentBrowser.ts.
  real_browser?: { cdp_host?: string; cdp_port?: number };
  // Scheduler tick interval + tool-call retry count — see scheduler/tick.ts,
  // scheduler/heartbeat.ts, run/loop.ts. max_model_retries bounds the AI SDK's own
  // exponential-backoff retries on the model call itself (network/5xx/429 only —
  // see run/loop.ts's streamText() call and ARCHITECTURE.md's resilience notes).
  agent?: {
    loop_interval_seconds?: number;
    max_tool_retries?: number;
    max_model_retries?: number;
    // Bounds how many consecutive truncated/trailing-off/invalid-call turns runLoop retries
    // before giving up (see run/loop.ts's classifyNoToolCallEnd).
    max_truncation_retries?: number;
    // Largest tool result (in characters) replayed into model context; anything over is cut to
    // head+tail and spilled to the workspace (see run/toolResultLimit.ts). Default 24000.
    max_tool_result_chars?: number;
    // What happens when a turn's history no longer fits the model's context budget (run/
    // messages.ts's HistoryExceedsContextError) — "always" auto-compacts regardless of trigger
    // (matches Pi's default compaction behavior: proactively keep going, never stop and wait for
    // a human); "automated" auto-compacts for scheduled/heartbeat runs (nothing watches those the
    // way a human watches a chat) and fails clearly for chat runs; "never" always fails the run
    // with a message pointing at the manual Compact action. On-demand compaction (POST /sessions/
    // :id/compact) is available regardless of this setting. Defaults to "always".
    auto_compact?: "never" | "automated" | "always";
    // Fraction of the context window history may fill before compaction (run/messages.ts's
    // reserveTokensFor). Default 0.75.
    compact_at?: number;
    // Newest history (estimated tokens) a compaction keeps verbatim instead of summarizing
    // (run/compact.ts's chooseCompactionBoundary). Default 20000.
    compact_keep_recent_tokens?: number;
    // When a turn ends with text and no tool call, whether to ask the [classifier] model if the
    // work looks unfinished and, if so, nudge the run to continue (run/continuation.ts) —
    // "always" for every trigger, "chat" only for chat runs, "never" to disable. Default "always".
    auto_continue?: "never" | "chat" | "always";
    // Consecutive auto-continues allowed before a text-only stop is taken as final. Default 2.
    max_auto_continues?: number;
  };
  // Bun.serve's bind address/port — see server.ts. PORT/HOST env vars win
  // over these when set.
  web?: { host?: string; port?: number };
  // Turns off both the scheduler tick and per-session heartbeats — see index.ts.
  schedule?: { enabled?: boolean };
  // Boot-time sweep of old sessions — see db/sessions.ts's pruneSessionsOlderThan.
  // Unset/0 disables pruning entirely.
  sessions?: { retention_days?: number };
  // [providers.<id>] tables — see models/registry.ts. base config.toml
  // ships "ollama-cloud" as the only entry; data/config.toml can add more
  // or override it via routes/settings.ts's PUT /providers/:id. Each
  // provider names its OWN vault secret (api_key_secret) — providers are
  // not special-cased against each other, but they also don't share one
  // credential, since two providers' keys are never interchangeable.
  // `kind` selects the wire protocol used to talk to base_url — absent means
  // "openai-compatible" (every provider entry written before this field
  // existed keeps working unchanged). See models/registry.ts's resolveModel().
  providers?: Record<
    string,
    { base_url: string; label?: string; api_key_secret?: string; kind?: "openai-compatible" | "ollama-native" }
  >;
  // [mcp_servers.<id>] tables — see mcp/registry.ts. User-added servers merge
  // in here; github/exa are always present too (mcp/registry.ts's
  // BUILTIN_SERVERS), so this file only needs to override their defaults.
  mcp_servers?: Record<
    string,
    {
      url: string;
      description?: string;
      secrets?: string[];
      secretHeaders?: Record<string, string>;
      authMode?: "headers" | "oauth" | "github-device";
      enabled?: boolean;
      defaultSafe?: boolean;
      prefixToolNames?: boolean;
      // Per-tool enable/disable + trust override, keyed by the server's OWN bare tool name (never
      // the namePrefix-ed exposed name) — see mcp/registry.ts's setMcpToolOverride/
      // pruneOrphanedToolOverrides for why bare-name keying and orphan pruning both matter here.
      tools?: Record<string, { enabled?: boolean; trust?: "sandboxed" | "egress" }>;
    }
  >;
  // GitHub device-flow OAuth (mcp/githubDeviceAuth.ts) — client_id is public,
  // safe to ship in repo-root config.toml, same as providers' base_url.
  // oauth_scope defaults to "repo read:org read:user" when unset.
  github?: { oauth_client_id?: string; oauth_scope?: string };
  // The sandbox's entire network policy — see sandbox/egressProxy.ts. Previously hardcoded
  // despite a comment there claiming it was config-driven.
  // Unset means the proxy falls back to its own built-in default list (new installs before this
  // section is ever written) — config.toml ships the same list explicitly so it's visible and
  // hand-editable, matching the rest of this file's "bootstrap and override" convention.
  sandbox?: { egress_allowlist?: string[] };
  [section: string]: unknown;
}

const REPO_CONFIG_PATH = process.env.CORTEX_CONFIG_PATH ?? repoPath("config.toml");
const OVERRIDE_CONFIG_PATH = process.env.CORTEX_CONFIG_OVERRIDE_PATH ?? repoPath("data/config.toml");

async function readTomlIfExists(path: string): Promise<Record<string, unknown>> {
  try {
    const text = await readFile(path, "utf-8");
    return parse(text) as Record<string, unknown>;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw err;
  }
}

let cached: CortexConfig | null = null;

export async function loadConfig(): Promise<CortexConfig> {
  if (cached) return cached;
  const base = await readTomlIfExists(REPO_CONFIG_PATH);
  const override = await readTomlIfExists(OVERRIDE_CONFIG_PATH);

  const merged: Record<string, unknown> = { ...base };
  for (const [section, value] of Object.entries(override)) {
    if (typeof value === "object" && value !== null && typeof merged[section] === "object") {
      merged[section] = { ...(merged[section] as object), ...(value as object) };
    } else {
      merged[section] = value;
    }
  }

  cached = merged as CortexConfig;
  return cached;
}

// config.toml ships [model].provider/name unconditionally -- no separate hardcoded default in
// callers to drift out of sync with it (same reasoning as classifier.ts's own config check).
// Shared by routes/chat.ts's POST /sessions and scheduler/tick.ts's runJob, which both used to
// carry their own copy of "ollama-cloud"/"deepseek-v4.1-flash" as a fallback.
export function requireDefaultModel(cfg: CortexConfig): { provider: string; name: string } {
  if (!cfg.model?.provider || !cfg.model?.name) {
    throw new Error("model.provider and model.name must be set in config.toml");
  }
  return { provider: cfg.model.provider, name: cfg.model.name };
}

// All writers below funnel through this so concurrent config writes serialize instead of racing
// on the override file. Confirmed live: firing many concurrent PATCH requests (a "deselect all"
// across a 43-tool MCP server) let two writers' writeFile()+rename() to the SAME shared tmp path
// interleave, torn-writing a null byte into the middle of data/config.toml and breaking every
// subsequent loadConfig() call until manually repaired. `.then(fn, fn)` (not just `.then(fn)`)
// keeps the chain alive even after a failed write — otherwise one rejected write would poison
// every write queued after it, since a rejected promise's `.then()` callback is skipped.
let writeQueue: Promise<unknown> = Promise.resolve();
function serializeConfigWrite<T>(fn: () => Promise<T>): Promise<T> {
  const result = writeQueue.then(fn, fn);
  writeQueue = result.then(
    () => undefined,
    () => undefined
  );
  return result;
}

let tmpFileCounter = 0;
async function writeOverrideFile(merged: Record<string, unknown>): Promise<void> {
  await mkdir(dirname(OVERRIDE_CONFIG_PATH), { recursive: true });
  // Unique per call (not a fixed `${path}.tmp`) — belt-and-suspenders on top of the serialization
  // above: even if a future caller somehow bypasses serializeConfigWrite, two writers can no
  // longer clobber the same tmp file mid-write.
  const tmp = `${OVERRIDE_CONFIG_PATH}.tmp.${process.pid}.${++tmpFileCounter}`;
  await writeFile(tmp, stringify(merged));
  await rename(tmp, OVERRIDE_CONFIG_PATH);
}

// Writes to the override file only (repo-root config.toml ships defaults and
// isn't meant to be touched at runtime — see this file's header comment).
// Shallow-merges into whatever's already there so a partial update (e.g.
// just [model]) doesn't clobber other override sections.
export async function updateConfigOverride(patch: Record<string, unknown>): Promise<CortexConfig> {
  return serializeConfigWrite(async () => {
    const existing = await readTomlIfExists(OVERRIDE_CONFIG_PATH);
    const merged: Record<string, unknown> = { ...existing };
    for (const [section, value] of Object.entries(patch)) {
      if (typeof value === "object" && value !== null && typeof merged[section] === "object") {
        merged[section] = { ...(merged[section] as object), ...(value as object) };
      } else {
        merged[section] = value;
      }
    }

    await writeOverrideFile(merged);
    cached = null; // next loadConfig() re-reads and re-merges with the base file
    return loadConfig();
  });
}

// Removes one key from a section of the override file only (e.g. one
// [providers.<id>] table). Returns false without writing if the key isn't
// present in the override — callers use that to distinguish "removed" from
// "this key only exists in the base config.toml and can't be deleted here".
export async function deleteConfigOverrideKey(section: string, key: string): Promise<boolean> {
  return serializeConfigWrite(async () => {
    const existing = await readTomlIfExists(OVERRIDE_CONFIG_PATH);
    const sectionValue = existing[section];
    if (typeof sectionValue !== "object" || sectionValue === null || !(key in sectionValue)) {
      return false;
    }
    const { [key]: _removed, ...rest } = sectionValue as Record<string, unknown>;
    const merged = { ...existing, [section]: rest };

    await writeOverrideFile(merged);
    cached = null;
    return true;
  });
}
