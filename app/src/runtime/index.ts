// Wires the runtime to the rest of the app: the box, the approval policy, shell secrets and the sessions index.
// This is the only place that names an adapter, so swapping the agent runtime is a change here.
import { DEFAULT_DECISION_MODEL, isOllamaKind, MODEL_PROFILES } from "@cortex/shared";
import { resolveProfile } from "../models/profiles.ts";
import { isUnattended } from "../sessions/unattended.ts";
import { HttpBox } from "../box/http.ts";
import type { Box } from "../box/port.ts";
import { boxUrl } from "../box/url.ts";
import { loadConfig, peekConfig } from "../config/load.ts";
import { cacheStatus, getConversationId, getMode, getSession, listActiveConversations, setModelTitle } from "../db/sessions.ts";
import { reindexChat } from "../db/chatSearch.ts";
import { dataPath } from "../config/paths.ts";
import { providerKind } from "../config/types.ts";
import { notify } from "../notifications/notify.ts";
import { createPolicy } from "../policy/modes.ts";
import { DEFAULT_THRESHOLDS, NO_DECISION_MODEL, review, type QuestionId, type ReviewConfig } from "../policy/review.ts";
import { vaultSecrets } from "../secrets/vaultSecrets.ts";
import { ensureChatDir } from "../workspace/layout.ts";
import type { AgentRuntime, RuntimeDeps, RuntimeHost } from "./port.ts";
import { createPiDurableRuntime } from "./piDurable/adapter.ts";
import { createCortexModelCatalog } from "./piDurable/models.ts";
import { buildSystemPrompt } from "./systemPrompt.ts";
import { deleteArtifactTool, listArtifactsTool, renderArtifactTool, renderImageTool } from "./tools/artifacts.ts";
import { appTools } from "./tools/apps.ts";
import { memoryTools } from "./tools/memory.ts";
import { browserTools } from "./tools/browser.ts";
import { connectionTools } from "./tools/connections.ts";
import { scheduleTools } from "./tools/schedule.ts";
import { searchChatsTool } from "./tools/searchChats.ts";
import { ollamaServerUrl } from "../models/ollama.ts";
import { resolveApiKey } from "../models/resolveApiKey.ts";
import { forSmallModelsOnDemand, type ToolSpec } from "./toolSpec.ts";

function createBox(): Box {
  return new HttpBox({ url: boxUrl(), token: () => process.env.EXEC_TOKEN ?? "" });
}

// Null when no Ollama provider is chosen (or the chosen one was removed): auto mode then asks for every call.
export async function reviewConfig(): Promise<ReviewConfig | null> {
  const cfg = await loadConfig();
  const r = cfg.review ?? {};
  const provider = r.provider ? cfg.providers?.[r.provider] : undefined;
  const kind = r.provider ? providerKind(r.provider, provider) : undefined;
  if (!provider || !isOllamaKind(kind)) return null;
  const secret = provider.api_key_secret;
  return {
    url: ollamaServerUrl(provider.base_url),
    ...(secret ? { apiKey: () => resolveApiKey(secret) } : {}),
    model: r.model ?? DEFAULT_DECISION_MODEL[kind],
    timeoutMs: (r.timeout_s ?? 20) * 1000,
    maxChars: r.max_chars ?? 6000,
    thresholds: { ...DEFAULT_THRESHOLDS, ...(r.thresholds as Partial<Record<QuestionId, number>> | undefined) },
  };
}

export const staticTools = async (): Promise<ToolSpec[]> => {
  const cfg = await loadConfig();
  return [
    renderArtifactTool,
    renderImageTool,
    ...forSmallModelsOnDemand("Cortex extras (scheduled tasks, apps, managing artifacts)", [deleteArtifactTool, listArtifactsTool, ...scheduleTools, ...appTools]),
    ...memoryTools,
    ...browserTools,
    ...(cfg.sessions?.cross_session === false ? [] : [searchChatsTool]),
  ] as ToolSpec[];
};

// Read again before each run, so a service connected later shows up without a restart.
async function builtinTools(): Promise<ToolSpec[]> {
  return [...(await staticTools()), ...(await connectionTools())];
}

let box: Box | undefined;
let runtime: AgentRuntime | undefined;

export const getBox = (): Box => (box ??= createBox());

export function getRuntime(): AgentRuntime {
  if (!runtime) throw new Error("The runtime has not started");
  return runtime;
}

// Tests install their own runtime and box.
export function setRuntimeForTest(r: AgentRuntime | undefined, b?: Box): void {
  runtime = r;
  if (b) box = b;
}

const host: RuntimeHost = {
  cwd: (sessionId) => ensureChatDir(getBox(), sessionId),
  profile: async (sessionId) => {
    const s = getSession(sessionId);
    return (s ? await resolveProfile(s.provider, s.model) : { profile: MODEL_PROFILES.default }).profile;
  },
  attended: (sessionId) => getSession(sessionId)?.trigger === "chat" && !isUnattended(sessionId),
  setTitle: (sessionId, title) => setModelTitle(sessionId, title),
  notify: (sessionId, kind, message) => {
    void notify({ title: kind === "blocked" ? "A chat is blocked" : "A chat failed", message, sessionId });
  },
  onStatus: (sessionId, status, error) => {
    cacheStatus(sessionId, status, error);
    // A chat that settled becomes searchable (unless it was deleted meanwhile). The index is derived, so a failure is logged and the run is unaffected.
    if (status !== "RUNNING")
      void runtime
        ?.view(getConversation(sessionId))
        .then((v) => getSession(sessionId) && reindexChat(sessionId, v.items))
        .catch((e) => console.error("[search] could not index", sessionId, e));
  },
};

const getConversation = (sessionId: string) => {
  const id = getConversationId(sessionId);
  if (!id) throw new Error(`Session ${sessionId} has no conversation`);
  return id;
};

export async function startRuntime(): Promise<AgentRuntime> {
  if (runtime) return runtime;
  const catalog = createCortexModelCatalog();
  const deps: RuntimeDeps = {
    box: getBox(),
    policy: createPolicy({
      mode: async (id) => getMode(id),
      review: async (call, signal) => {
        const cfg = await reviewConfig();
        return cfg ? review(call, cfg, undefined, signal) : NO_DECISION_MODEL;
      },
    }),
    secrets: vaultSecrets,
    host,
    tools: builtinTools,
    systemPrompt: (sessionId) => buildSystemPrompt(sessionId, getBox()),
  };
  runtime = await createPiDurableRuntime(deps, {
    dbPath: dataPath("runs.db"),
    models: catalog.models,
    ensureModel: catalog.ensure,
    settings: () => {
      const cfg = peekConfig();
      return {
        autoCompact: cfg?.agent?.auto_compact === false || cfg?.agent?.auto_compact === "never" ? false : true,
        timeoutMs: (cfg?.model?.timeout_s ?? 120) * 1000,
        maxRetries: cfg?.agent?.max_model_retries ?? 3,
      };
    },
    liveChats: listActiveConversations,
  });
  // Resumes whatever an earlier process left unfinished.
  await runtime.start();
  return runtime;
}
