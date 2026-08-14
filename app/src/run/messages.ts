import type { ModelMessage } from "ai";
import { getSnapshot } from "../db/events.ts";
import { buildMessageContent } from "../attachments/attachments.ts";
import { supportsVision } from "../models/capabilities.ts";
import { getModelCapabilities } from "../models/discovery.ts";
import { loadConfig } from "../config/load.ts";
import type { ToolDef } from "./loop.ts";

// Char-count / 4 — a standard rough token estimate, not a real tokenizer.
// Good enough for a trim boundary (which only needs to be "roughly right,
// erring toward keeping less"), not worth a tokenizer dependency for.
function estimateTokens(message: ModelMessage): number {
  const text = typeof message.content === "string" ? message.content : JSON.stringify(message.content);
  return Math.ceil(text.length / 4);
}

const loggedUnknownContext = new Set<string>();
const loggedBadBudget = new Set<string>();

// Keeps the most recent messages that fit within tokenBudget, then repairs
// the one way trimming from the head can leave a dangling tool-call/tool-
// result pair: a "tool" result message surviving the cut while its
// originating "assistant" tool-call message got trimmed away — either half
// present without the other is a hard API error for most providers, not a
// soft degradation.
//
// The reverse (a surviving tool-call with no result) is NOT trimming
// damage and must never be dropped: tool.call always precedes tool.result
// in the event log, and trimming only cuts from the head, so a call that
// survives the slice already had its result (if any) survive too — UNLESS
// the call is still genuinely pending (e.g. mid-approval), which is exactly
// the state the next model turn needs to see, not have stripped.
export function trimHistoryToBudget(messages: ModelMessage[], tokenBudget: number | null): ModelMessage[] {
  if (tokenBudget === null) return messages; // unknown context window — don't guess, don't trim

  if (messages.length === 0) return messages;

  // Always keeps at least the single most recent message, even if it alone
  // exceeds tokenBudget — an empty history is a worse failure than a
  // slightly-over-budget one, and the most recent message is often a
  // genuinely pending tool-call the next turn needs to see regardless.
  let used = 0;
  let cutIndex = messages.length - 1;
  for (let i = messages.length - 1; i >= 0; i--) {
    used += estimateTokens(messages[i]!);
    if (used > tokenBudget && i !== messages.length - 1) {
      cutIndex = i + 1;
      break;
    }
    cutIndex = i;
  }
  const sliced = messages.slice(cutIndex);

  const survivingCallIds = new Set<string>();
  for (const m of sliced) {
    if (!Array.isArray(m.content)) continue;
    for (const part of m.content) {
      if (part.type === "tool-call") survivingCallIds.add(part.toolCallId);
    }
  }

  return sliced.filter((m) => {
    if (m.role !== "tool" || !Array.isArray(m.content)) return true;
    return m.content.every((part) => part.type !== "tool-result" || survivingCallIds.has(part.toolCallId));
  });
}

// There is no system prompt in this codebase (loop.ts's streamText call has
// no `system` field) — the only invisible-to-trimHistoryToBudget cost is
// the tool definitions themselves (name + description + JSON Schema),
// which the AI SDK sends on every turn regardless of history length, and
// which varies a lot by mode (dangerous mode's tool set is much larger than
// basic's). Estimated the same char-count/4 way as everything else here,
// over name+description (the dominant, cheaply-available part) plus a
// flat per-tool allowance for the JSON-Schema wrapper (field names,
// braces, the schema itself) that the description text doesn't capture.
const SCHEMA_OVERHEAD_CHARS_PER_TOOL = 150;

function estimateToolOverheadTokens(tools: ToolDef[]): number {
  const descriptionChars = tools.reduce((sum, t) => sum + t.name.length + t.description.length, 0);
  return Math.ceil((descriptionChars + tools.length * SCHEMA_OVERHEAD_CHARS_PER_TOOL) / 4);
}

async function resolveTokenBudget(providerId: string, modelId: string, tools: ToolDef[]): Promise<number | null> {
  const { contextLength } = await getModelCapabilities(providerId, modelId);
  if (contextLength === null) {
    const key = `${providerId}:${modelId}`;
    if (!loggedUnknownContext.has(key)) {
      loggedUnknownContext.add(key);
      console.warn(
        `Model "${modelId}" (provider "${providerId}"): context window not detected — history trimming ` +
          `disabled for this model. It isn't listed in models.dev's catalog under this provider; other ` +
          `providers/models replay full history.`
      );
    }
    return null;
  }

  const cfg = await loadConfig();
  const maxTokens = cfg.model?.max_tokens ?? 4096;
  const reserve = Math.min(maxTokens, Math.floor(contextLength / 2));
  const budget = contextLength - reserve - estimateToolOverheadTokens(tools);

  if (budget <= 0) {
    const key = `${providerId}:${modelId}`;
    if (!loggedBadBudget.has(key)) {
      loggedBadBudget.add(key);
      console.warn(
        `Model "${modelId}" (provider "${providerId}"): context window (${contextLength}) leaves no room for ` +
          `history after reserving ${reserve} tokens for output — check [model].max_tokens. Trimming disabled.`
      );
    }
    return null;
  }
  return budget;
}

// Screenshot bytes must never reach the model as JSON-stringified text —
// that's exactly how a model that can't see a CAPTCHA it just
// "photographed" ends up trying to retype the base64 back out verbatim
// instead of recognizing it needs a human (see browser_request_takeover).
// Checked by tool name, not by structurally duck-typing the result shape:
// browser_screenshot (tools/browser.ts) is the only tool that returns
// {mimeType, base64} today, and the caller already has the tool name to
// hand — no need for a separate reusable type-guard for a hypothetical
// second tool with the same shape. Tool results aren't routed through
// vision content blocks yet (unlike user-message attachments, see
// buildMessageContent below), so even when `vision` is true the bytes still
// get stripped here — but the placeholder text must say so honestly instead
// of claiming the model has no vision support when it actually does.
function buildToolResultOutput(toolName: string, result: unknown, vision: boolean) {
  if (toolName !== "browser_screenshot" || typeof result !== "object" || result === null) {
    return { type: "json" as const, value: result as any };
  }
  const base64 = (result as Record<string, unknown>).base64;
  if (typeof base64 !== "string") return { type: "json" as const, value: result as any };

  const note = vision
    ? `[${base64.length} base64 chars omitted — tool results aren't routed through vision content blocks yet, ` +
      `only message attachments are. Use browser_read for the page's text content.]`
    : `[${base64.length} base64 chars omitted — this model has no vision support and can't see images. ` +
      `Use browser_read for the page's text content, or browser_request_takeover if a human needs to look.]`;

  return {
    type: "json" as const,
    value: { ...(result as Record<string, unknown>), base64: note },
  };
}

// Reconstructs model-ready message history from the event log. Only
// consumes durable events (user.message, assistant.message, tool.call,
// tool.result) — assistant.delta events are transient streaming chunks for
// the live UI and are never replayed into model context (the corresponding
// assistant.message is the authoritative final text).
//
// modelId decides, on EVERY call, whether a user.message's attachments
// re-render as vision content blocks — unlike the old Python app (which
// froze that decision once at send time), switching from a vision model to
// a text-only one mid-conversation makes previously-sent images fall back
// to the "not shown" text note on the next turn, and switching back
// restores them. Deliberate: this only stores the workspace path per
// attachment (see shared/src/events.ts's AttachmentMeta), not base64 bytes,
// so there's no frozen copy to fall back to even if we wanted one.
export async function buildMessages(
  sessionId: string,
  providerId: string,
  modelId: string,
  tools: ToolDef[] = []
): Promise<ModelMessage[]> {
  const events = getSnapshot(sessionId);
  const messages: ModelMessage[] = [];
  const toolNameByCallId = new Map<string, string>();
  const vision = await supportsVision(providerId, modelId);

  // A steering user.message can be appended to the event log WHILE a tool
  // call is still executing (or paused for approval) — the HTTP handler and
  // the run loop's await on execute()/approval race independently, so the
  // log can read tool.call(X) -> user.message -> tool.result(X). Replayed
  // verbatim that puts a user message between an open tool-call and its
  // result, which the AI SDK's prompt converter hard-rejects
  // (AI_MissingToolResultsError) regardless of the result showing up later
  // in the array. Defer any non-tool event seen while calls are still
  // outstanding until every open call has resolved, so the emitted order
  // always keeps each tool-call adjacent to its result.
  const pendingCallIds = new Set<string>();
  const deferred: (typeof events)[number][] = [];

  const processEvent = async (event: (typeof events)[number]) => {
    const p = event.payload;
    switch (p.type) {
      case "user.message": {
        const content = p.attachments?.length
          ? await buildMessageContent(sessionId, p.text, p.attachments, vision)
          : p.text;
        messages.push({ role: "user", content } as ModelMessage);
        break;
      }
      case "assistant.message":
        messages.push({ role: "assistant", content: p.text });
        break;
      case "tool.call":
        toolNameByCallId.set(p.callId, p.toolName);
        messages.push({
          role: "assistant",
          content: [
            { type: "tool-call", toolCallId: p.callId, toolName: p.toolName, input: p.args },
          ],
        });
        break;
      case "tool.result":
        messages.push({
          role: "tool",
          content: [
            {
              type: "tool-result",
              toolCallId: p.callId,
              toolName: toolNameByCallId.get(p.callId) ?? "",
              output: buildToolResultOutput(toolNameByCallId.get(p.callId) ?? "", p.result, vision),
            },
          ],
        });
        break;
      default:
        break; // approval.*, session.*, process.*, error — not part of model context
    }
  };

  const flushDeferred = async () => {
    const toReplay = deferred.splice(0, deferred.length);
    for (const event of toReplay) await processEvent(event);
  };

  for (const event of events) {
    const p = event.payload;
    if (p.type === "tool.call") {
      pendingCallIds.add(p.callId);
      await processEvent(event);
    } else if (p.type === "tool.result") {
      pendingCallIds.delete(p.callId);
      await processEvent(event);
      if (pendingCallIds.size === 0) await flushDeferred();
    } else if (pendingCallIds.size > 0) {
      // A call is still open (mid-execution or awaiting approval) — hold
      // this event back so it can't land between the tool-call and its
      // eventual result.
      deferred.push(event);
    } else {
      await processEvent(event);
    }
  }
  // Flush stragglers left behind by a call that's still genuinely open at
  // the end of the log (e.g. paused for approval) — better than silently
  // dropping the message from context; the SDK-invalid case this guards
  // against normally can't occur here since a session paused for approval
  // rejects new user messages (see chat.ts) until the call resolves.
  await flushDeferred();

  const tokenBudget = await resolveTokenBudget(providerId, modelId, tools);
  return trimHistoryToBudget(messages, tokenBudget);
}
