// The Pi Durable adapter: the only code that talks to the agent runtime package. It owns the run store (runs.db),
// turns Cortex's tool specs into Pi Durable tools, and derives ChatView from Pi Durable's view of a conversation.
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { Models } from "@earendil-works/pi-ai";
import {
  ConversationBusy as PiConversationBusy,
  Harness,
  createRegistry,
  defineExtension,
  section,
  type Conversation,
  type ConversationId as PiConversationId,
  type ConversationView,
} from "@earendil-works/pi-durable";
import { createToolSearchTool, TOOL_SEARCH_TOOL_NAME } from "@earendil-works/pi-durable/tool-search";
import { createEditTool, createReadTool, createWriteTool } from "@earendil-works/pi-durable/tools";
import { APPROVED_FOLLOW_UP, DECLINED_FOLLOW_UP, tagSource, type ChatView, type SessionStatus } from "@cortex/shared";
import { ConversationBusy, type AgentRuntime, type ConversationId, type ModelRef, type RuntimeDeps, type SubmitInput } from "../port.ts";
import { REPORT_BLOCKED, SET_TITLE, reportBlockedTool, setTitleTool } from "../tools/session.ts";
import { bashTool } from "../tools/bash.ts";
import { BoxExecutionEnv } from "./boxEnv.ts";
import { openBunSqliteStorage, type RunStore } from "./bunSqlite.ts";
import { ApprovalsDoc, ChatDoc } from "./state.ts";
import { REWIND, planRewind, type RewindData } from "./rewind.ts";
import { toPiTool } from "./tools.ts";
import { deferredFor, type ToolSpec } from "../toolSpec.ts";
import { APPROVAL_DECISION, ARTIFACT_HIDE, ARTIFACT_RENAME, NOTE, deriveView, type ApprovalDecisionData, type ArtifactHideData, type ArtifactRenameData, type NoteData } from "./view.ts";

const ctx = BACKGROUND_CONTEXT;
const THINKING_LEVELS = new Set(["minimal", "low", "medium", "high", "xhigh", "max"]);
const IDLE_DROP_MS = 30_000;
const EMIT_EVERY_MS = 80;
// A manual compaction keeps only the latest turn; the library default keeps 20000 tokens, so short chats would never shrink.
const MANUAL_KEEP_RECENT_TOKENS = 1;
// Four characters to a token is close enough to show where a context window goes.
const estimateTokens = (text: string) => Math.ceil(text.length / 4);

interface PiDurableOptions {
  // Where runs.db lives, or an already open store (tests use memory).
  dbPath?: string;
  storage?: RunStore;
  models: Models;
  // Makes a model known to `models` and reports its context window.
  ensureModel(ref: ModelRef): Promise<{ contextWindow: number }>;
  settings?: () => { autoCompact?: boolean; timeoutMs?: number; maxRetries?: number };
  // Chats the sessions index believes are still active, refreshed at start.
  liveChats?: () => { sessionId: string; conversationId: string }[];
}

interface Tracker {
  conversationId: string;
  sessionId: string;
  conversation: Conversation;
  state: { value: ConversationView; subscribe(cb: () => void): () => void; dispose(): void };
  unsubscribe: () => void;
  view: ChatView;
  listeners: Set<(v: ChatView) => void>;
  timer?: ReturnType<typeof setTimeout>;
  idleTimer?: ReturnType<typeof setTimeout>;
}

// Pi's tool_search says only that some tools are not offered; this names where they come from, so the model knows what to search for.
function toolSearchTool(specs: ToolSpec[]) {
  const tool = createToolSearchTool();
  const groups = [...new Set(specs.filter((s) => s.defer && s.group).map((s) => s.group))].sort();
  return groups.length ? { ...tool, description: `${tool.description}\n\nTools not offered upfront come from: ${groups.join("; ")}.` } : tool;
}

export async function createPiDurableRuntime(deps: RuntimeDeps, opts: PiDurableOptions): Promise<AgentRuntime> {
  const storage = opts.storage ?? (await openBunSqliteStorage(opts.dbPath ?? ":memory:"));
  const windows = new Map<string, number>();

  const registry = createRegistry();
  registry.install(defineExtension({ name: "files", tools: [createReadTool(), createWriteTool(), createEditTool()] }));

  // Connected services come and go, so the cortex extension is rebuilt whenever the tool list differs from what is installed.
  let installed = "";
  let offered: ToolSpec[] = [];
  async function installCortexTools(): Promise<void> {
    const specs = [bashTool, setTitleTool(deps.host), reportBlockedTool(deps.host), ...(await deps.tools())];
    offered = specs;
    const signature = JSON.stringify(specs.map((s) => [s.name, s.description, s.parameters, s.defer, s.group]));
    if (signature === installed) return;
    registry.install(
      defineExtension({
        name: "cortex",
        tools: [...specs.map((s) => toPiTool(s, deps, (id) => runtime.view(String(id)))), ...(specs.some((s) => s.defer) ? [toolSearchTool(specs)] : [])],
        sections: [
          section(
            "cortex",
            async (input) => {
              const sessionId = (await input.read.snapshot(ChatDoc, input.conversationId, ctx))?.sessionId;
              return sessionId ? deps.systemPrompt(sessionId) : undefined;
            },
            { tag: false }
          ),
        ],
      })
    );
    installed = signature;
  }
  await installCortexTools();

  // Every deferred tool is registered deferred; a chat whose profile does not defer some of them is given those up front, and tool_search only while something is still deferred for it.
  async function offerTools(conversation: Conversation): Promise<void> {
    const sessionId = (await harness.snapshot(ChatDoc, conversation.id, ctx))?.sessionId;
    const profile = sessionId ? await deps.host.profile(sessionId).catch((e) => console.error("[runtime] no model profile, tools stay on demand", sessionId, e)) : undefined;
    if (!profile || profile.deferTools) return; // a lookup that fails must not stop the run
    const upfront = new Set(offered.filter((s) => s.defer && !deferredFor(s, profile)).map((s) => s.name));
    const agent = await conversation.agent(ctx);
    const add = [...agent.tools, ...agent.deferred].filter((t) => t.deferred === true && (upfront.has(t.name) || agent.tools.includes(t)));
    const remove = offered.some((s) => deferredFor(s, profile)) ? [] : agent.tools.filter((t) => t.name === TOOL_SEARCH_TOOL_NAME);
    await conversation.configure({ modelTools: { add, remove } }, ctx);
  }

  // The policy is harness-wide, so it applies to any compaction that starts while a manual one runs.
  let manualCompactions = 0;
  const harness = await Harness.open(
    storage,
    {
      models: opts.models,
      registry,
      settings: {
        get compaction() {
          return { enabled: opts.settings?.().autoCompact ?? true, ...(manualCompactions > 0 && { keepRecentTokens: MANUAL_KEEP_RECENT_TOKENS }) };
        },
        get stream() {
          return { timeoutMs: opts.settings?.().timeoutMs };
        },
        get retry() {
          return { maxRetries: opts.settings?.().maxRetries ?? 3 };
        },
      },
      env: async ({ conversationId, read }) => {
        const sessionId = (await read.snapshot(ChatDoc, conversationId, ctx))?.sessionId;
        return sessionId ? new BoxExecutionEnv(deps.box, await deps.host.cwd(sessionId)) : undefined;
      },
      onReport: (e) => console.error("[pi-durable]", e),
    },
    ctx
  );

  // Models register lazily, so a conversation's model is made known again before it is submitted to or resumed.
  async function ensureConversationModel(conversation: Conversation): Promise<void> {
    const m = (await conversation.agent(ctx)).model;
    if (!m) return;
    const { contextWindow } = await opts.ensureModel({ provider: m.provider, model: m.modelId });
    windows.set(`${m.provider}/${m.modelId}`, contextWindow);
  }

  const trackers = new Map<string, Tracker>();
  const lastStatus = new Map<string, SessionStatus>();

  const conversationOf = async (id: string): Promise<Conversation> => {
    const c = await harness.conversation(Number(id) as PiConversationId, ctx);
    if (!c) throw new Error(`Unknown conversation ${id}`);
    return c;
  };

  const windowOf = (c: ConversationView): number | undefined => {
    const m = (c.docs["pi.agent"] as { model?: { provider: string; modelId: string } } | undefined)?.model;
    return m ? windows.get(`${m.provider}/${m.modelId}`) : undefined;
  };

  function publish(t: Tracker) {
    t.timer = undefined;
    const value = t.state.value;
    t.view = deriveView(value, { sessionId: t.sessionId, contextWindow: windowOf(value) });
    const previous = lastStatus.get(t.sessionId);
    if (previous !== t.view.status) {
      lastStatus.set(t.sessionId, t.view.status);
      deps.host.onStatus(t.sessionId, t.view.status, t.view.error);
    }
    for (const on of t.listeners) on(t.view);
    scheduleIdleDrop(t);
  }

  function scheduleIdleDrop(t: Tracker) {
    clearTimeout(t.idleTimer);
    if (t.listeners.size === 0 && t.view.status !== "RUNNING") {
      t.idleTimer = setTimeout(() => dropTracker(t.conversationId), IDLE_DROP_MS);
    }
  }

  function dropTracker(id: string) {
    const t = trackers.get(id);
    if (!t || t.listeners.size > 0 || t.view.status === "RUNNING") return;
    clearTimeout(t.timer);
    clearTimeout(t.idleTimer);
    t.unsubscribe();
    t.state.dispose();
    trackers.delete(id);
  }

  const tracking = new Map<string, Promise<Tracker>>();

  // One live derived view per active conversation, shared by every watcher and by the status index.
  function track(id: string): Promise<Tracker> {
    const existing = trackers.get(id);
    if (existing) return Promise.resolve(existing);
    let pending = tracking.get(id);
    if (!pending) {
      pending = (async () => {
        const conversation = await conversationOf(id);
        const sessionId = (await harness.snapshot(ChatDoc, Number(id) as PiConversationId, ctx))?.sessionId;
        if (!sessionId) throw new Error(`Conversation ${id} has no chat`);
        const state = await conversation.viewState(ctx);
        const t: Tracker = {
          conversationId: id,
          sessionId,
          conversation,
          state,
          unsubscribe: () => {},
          view: deriveView(state.value, { sessionId, contextWindow: windowOf(state.value) }),
          listeners: new Set(),
        };
        t.unsubscribe = state.subscribe(() => {
          if (!t.timer) t.timer = setTimeout(() => publish(t), EMIT_EVERY_MS);
        });
        trackers.set(id, t);
        publish(t);
        return t;
      })().finally(() => tracking.delete(id));
      tracking.set(id, pending);
    }
    return pending;
  }

  // Any commit to a conversation keeps its tracker, and so the sessions index, current.
  const stopCommits = harness.subscribeCommits((pub) => {
    const touched = new Set<string>();
    for (const change of pub.changes) {
      const conv =
        "conversationId" in change
          ? change.conversationId
          : "value" in change && change.value && "conversationId" in change.value
            ? change.value.conversationId
            : undefined;
      if (conv) touched.add(String(conv));
    }
    for (const id of touched) if (!trackers.has(id)) void track(id).catch((e) => console.error("[runtime] could not track", id, e));
  });

  // A user edit of an artifact is a log entry like any other, so reloads, restarts and rewinds agree on it.
  async function recordArtifactEdit(id: string, kind: string, data: ArtifactHideData | ArtifactRenameData) {
    const conversation = await conversationOf(id);
    await conversation.commit(async (tx) => {
      await tx.appendEntry(conversation.id, { kind, data });
    }, ctx);
    void track(id).catch((e) => console.error("[runtime] could not track", id, e));
  }

  const runtime: AgentRuntime = {
    async start() {
      // Work left unfinished needs its models registered before the scheduler picks it up.
      const unfinished = new Set((await harness.inspect(ctx)).tasks.map((t) => t.record.conversationId));
      for (const id of unfinished) {
        const conversation = await harness.conversation(id, ctx);
        if (conversation) await ensureConversationModel(conversation).catch((e) => console.error("[runtime] could not prepare the model for", id, e));
      }
      harness.resume();
      for (const c of opts.liveChats?.() ?? []) void track(c.conversationId).catch((e) => console.error("[runtime] could not track", c.conversationId, e));
    },

    async create({ sessionId, model }) {
      const { contextWindow } = await opts.ensureModel(model);
      windows.set(`${model.provider}/${model.model}`, contextWindow);
      const conversation = await harness.createConversation(
        {
          ownership: { kind: "ownerless" },
          agent: {
            model: { provider: model.provider, modelId: model.model },
            thinkingLevel: model.reasoningEffort && THINKING_LEVELS.has(model.reasoningEffort) ? (model.reasoningEffort as never) : undefined,
          },
          init: async (tx, id) => {
            (await tx.doc(ChatDoc, id)).sessionId = sessionId;
          },
        },
        ctx
      );
      return String(conversation.id);
    },

    async configure(id, { model }) {
      const { contextWindow } = await opts.ensureModel(model);
      windows.set(`${model.provider}/${model.model}`, contextWindow);
      await (
        await conversationOf(id)
      ).configure(
        {
          model: { provider: model.provider, modelId: model.model },
          thinkingLevel: model.reasoningEffort && THINKING_LEVELS.has(model.reasoningEffort) ? (model.reasoningEffort as never) : null,
        },
        ctx
      );
    },

    async submit(id, input: SubmitInput) {
      await installCortexTools();
      const conversation = await conversationOf(id);
      await ensureConversationModel(conversation);
      await offerTools(conversation);
      const content = input.images?.length
        ? [{ type: "text" as const, text: input.text }, ...input.images.map((i) => ({ type: "image" as const, data: i.data, mimeType: i.mimeType }))]
        : input.text;
      try {
        await conversation.submit(
          { type: "input", content, requestId: input.requestId, whenBusy: input.whenBusy === "queue" ? "followUp" : input.whenBusy },
          ctx
        );
      } catch (e) {
        if (e instanceof PiConversationBusy) throw new ConversationBusy();
        throw e;
      }
      void track(id).catch((e) => console.error("[runtime] could not track", id, e));
    },

    async abort(id) {
      await (await conversationOf(id)).abort(ctx);
    },

    async view(id) {
      const t = await track(id);
      // Derived from the live state, not the throttled copy, so a read right after a change sees it.
      return deriveView(t.state.value, { sessionId: t.sessionId, contextWindow: windowOf(t.state.value) });
    },

    watch(id, on) {
      let closed = false;
      let attached: Tracker | undefined;
      void track(id)
        .then((t) => {
          if (closed) return;
          attached = t;
          clearTimeout(t.idleTimer);
          t.listeners.add(on);
          on(t.view);
        })
        .catch((e) => console.error("[runtime] watch failed", id, e));
      return () => {
        closed = true;
        if (attached) {
          attached.listeners.delete(on);
          scheduleIdleDrop(attached);
        }
      };
    },

    async rewind(id, itemId) {
      const t = await track(id);
      const view = deriveView(t.state.value, { sessionId: t.sessionId });
      if (view.status === "RUNNING" || view.status === "WAITING_FOR_CONFIRMATION" || view.queued.length) throw new ConversationBusy();
      const doomed = planRewind(t.state.value.entries, itemId);
      const data: RewindData = { from: Number(itemId) };
      await t.conversation.commit(async (tx) => {
        const approvals = await tx.doc(ApprovalsDoc, t.conversation.id);
        approvals.pending = [];
        approvals.approved = [];
        await tx.appendEntry(t.conversation.id, { kind: REWIND, data, edits: doomed.map((e) => ({ target: e.id, action: "omit" as const })) });
      }, ctx);
      return id;
    },

    async decide(id, approvalId, answer) {
      const conversation = await conversationOf(id);
      await ensureConversationModel(conversation);
      await conversation.commit(async (tx) => {
        const doc = await tx.doc(ApprovalsDoc, conversation.id);
        const at = doc.pending.findIndex((p) => p.approvalId === approvalId);
        if (at < 0) throw new Error("No pending approval with that id");
        const [pending] = doc.pending.splice(at, 1);
        if (answer === "approve") doc.approved.push({ hash: pending!.hash, at: Date.now() });
        const data: ApprovalDecisionData = { approvalId, answer };
        await tx.appendEntry(conversation.id, { kind: APPROVAL_DECISION, data });
      }, ctx);
      const text = answer === "approve" ? APPROVED_FOLLOW_UP : DECLINED_FOLLOW_UP;
      await conversation.submit({ type: "input", content: tagSource("system", text), requestId: `approval:${approvalId}`, whenBusy: "followUp" }, ctx);
      void track(id).catch((e) => console.error("[runtime] could not track", id, e));
    },

    async hideArtifact(id, key) {
      await recordArtifactEdit(id, ARTIFACT_HIDE, { target: key } satisfies ArtifactHideData);
    },

    async renameArtifact(id, key, title) {
      await recordArtifactEdit(id, ARTIFACT_RENAME, { target: key, title } satisfies ArtifactRenameData);
    },

    async footprint(id) {
      const sessionId = (await harness.snapshot(ChatDoc, Number(id) as PiConversationId, ctx))?.sessionId;
      const tools = (await (await conversationOf(id)).agent(ctx)).tools; // what the model is sent, so a deferred tool counts only once loaded or preloaded
      return {
        system: sessionId ? estimateTokens(await deps.systemPrompt(sessionId)) : 0,
        tools: estimateTokens(JSON.stringify(tools.map(({ name, description, parameters }) => ({ name, description, parameters })))),
        toolCount: tools.length,
      };
    },

    async note(id, text) {
      const data: NoteData = { text, tone: "info" };
      await (
        await conversationOf(id)
      ).submit({ type: "write", entry: { kind: NOTE, data, model: [{ role: "user", content: tagSource("system", text), timestamp: Date.now() }] } }, ctx);
      void track(id).catch((e) => console.error("[runtime] could not track", id, e));
    },

    async compact(id, instructions) {
      const conversation = await conversationOf(id);
      manualCompactions++;
      try {
        const { state } = await harness.waitForTask(await conversation.compact(instructions, ctx), ctx);
        const outcome = state.outcome;
        if (outcome.status !== "completed") throw new Error(outcome.status === "failed" ? outcome.error.message : `compaction ${outcome.status}`);
        return Boolean(outcome.result.entryId ?? outcome.result.submissionId);
      } finally {
        manualCompactions--;
      }
    },

    async delete(id) {
      const t = trackers.get(id);
      if (t) {
        if (t.view.status === "RUNNING") throw new ConversationBusy();
        t.listeners.clear();
        dropTracker(id);
        lastStatus.delete(t.sessionId);
      }
      await storage.deleteConversation(Number(id));
    },

    async reclaimSpace() {
      await storage.vacuum();
    },

    async close() {
      stopCommits();
      for (const id of [...trackers.keys()]) {
        const t = trackers.get(id)!;
        t.listeners.clear();
        t.view = { ...t.view, status: "FINISHED" };
        dropTracker(id);
      }
      await harness.close(ctx);
    },
  };
  return runtime;
}
