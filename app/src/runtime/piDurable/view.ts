// Derives Cortex's ChatView from the Pi Durable view of one conversation. This is the only place that reads its entry shapes.
import type { ChatItem, ChatView, SessionStatus, ToolStatus } from "@cortex/shared";
import { APPROVED_FOLLOW_UP, DECLINED_FOLLOW_UP, splitAttachments, splitSource } from "@cortex/shared";
import { basename, extname } from "node:path";
import type { ConversationView } from "@earendil-works/pi-durable";
import { omittedIds } from "./rewind.ts";

type Json = unknown;
type Entry = ConversationView["entries"][number];

export const APPROVAL_REQUEST = "cortex.approval";
export const APPROVAL_DECISION = "cortex.approval-decision";
export const NOTE = "cortex.note";
export const ARTIFACT_HIDE = "cortex.artifact-hide";
export const ARTIFACT_RENAME = "cortex.artifact-rename";

export type ApprovalRequestData = { approvalId: string; tool: string; args: unknown; reason: string; secrets?: string[] };
export type ApprovalDecisionData = { approvalId: string; answer: "approve" | "reject" };
// `target` is an artifact key: every version of it.
export type ArtifactHideData = { target: string };
export type ArtifactRenameData = { target: string; title: string };
export type NoteData = { text: string; tone: "info" | "warn" };

const OUTPUT_CAP = 20_000;
const IMAGE_EXT = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg"]);

function attachmentKind(path: string) {
  const ext = extname(path).toLowerCase();
  if (IMAGE_EXT.has(ext)) return "image" as const;
  if (ext === ".pdf") return "pdf" as const;
  if ([".txt", ".md", ".csv", ".json", ".log", ".html"].includes(ext)) return "text" as const;
  return "other" as const;
}

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map((c: { type?: string; text?: string }) => (c.type === "text" ? (c.text ?? "") : "")).join("");
}

function tail(text: string): string {
  return text.length > OUTPUT_CAP ? `…${text.slice(-OUTPUT_CAP)}` : text;
}

interface Block {
  type: string;
  text?: string;
  thinking?: string;
  id?: string;
  name?: string;
  arguments?: unknown;
}

// A tool call's args may arrive partial while streaming.
function secretsOf(args: unknown): string[] | undefined {
  const s = (args as { secrets?: unknown } | null)?.secrets;
  return Array.isArray(s) && s.length ? s.filter((x): x is string => typeof x === "string") : undefined;
}

interface DeriveOptions {
  sessionId: string;
  contextWindow?: number;
}

export function deriveView(view: ConversationView, opts: DeriveOptions): ChatView {
  const items: ChatItem[] = [];
  const toolAt = new Map<string, number>();
  const requests = new Map<string, { index: number; data: ApprovalRequestData }>();
  const hidden = new Set<ChatItem>();
  // The name an artifact carries across versions: a render without a title keeps it, and a rename sets it.
  const titleByKey = new Map<string, string>();
  // Hides what has been shown so far; a later render with the same key starts a fresh artifact.
  const hide = (target: string) => {
    for (const it of items) if (it.kind === "artifact" && it.key === target) hidden.add(it);
    titleByKey.delete(target);
  };
  let sawUser = false;
  let lastStop: string | undefined;
  let lastError: string | undefined;
  let contextTokens: number | undefined;

  const rewound = omittedIds(view.entries);
  for (const entry of view.entries as readonly Entry[]) {
    if (rewound.has(entry.id)) continue;
    const model = entry.model as readonly Json[] | undefined;
    switch (entry.kind) {
      case "pi.user": {
        const msg = model?.[0] as { content?: unknown } | undefined;
        const { source, text: tagged } = splitSource(textOf(msg?.content));
        const { text, paths } = splitAttachments(tagged);
        sawUser = true;
        if (source === "system" && (text === APPROVED_FOLLOW_UP || text === DECLINED_FOLLOW_UP)) break;
        items.push({
          kind: "user",
          id: String(entry.id),
          text,
          ...(source ? { source } : {}),
          ...(paths.length ? { attachments: paths.map((p) => ({ filename: basename(p), relPath: p, kind: attachmentKind(p), size: 0 })) } : {}),
        });
        break;
      }
      case "pi.assistant": {
        const msg = model?.[0] as { content?: Block[]; stopReason?: string; errorMessage?: string; usage?: { totalTokens?: number; input?: number; cacheRead?: number } } | undefined;
        lastStop = msg?.stopReason;
        if (msg?.stopReason === "error") lastError = msg.errorMessage ?? "The model request failed.";
        else if (msg?.stopReason !== "aborted") contextTokens = msg?.usage?.totalTokens ?? contextTokens;
        (msg?.content ?? []).forEach((b, i) => {
          const id = `${entry.id}:${i}`;
          if (b.type === "thinking" && b.thinking) items.push({ kind: "reasoning", id, text: b.thinking, streaming: false });
          else if (b.type === "text" && b.text) items.push({ kind: "assistant", id, text: b.text, streaming: false });
          else if (b.type === "toolCall" && b.id) {
            toolAt.set(b.id, items.length);
            items.push({ kind: "tool", id: b.id, name: b.name ?? "tool", args: b.arguments ?? {}, status: "running", secrets: secretsOf(b.arguments) });
          }
        });
        if (msg?.stopReason === "error") items.push({ kind: "error", id: `${entry.id}:error`, message: lastError! });
        break;
      }
      case "pi.tool-result": {
        const msg = model?.[0] as { toolCallId?: string; content?: unknown; isError?: boolean; durationMs?: number; details?: { cortex?: { blocked?: boolean; artifact?: Json; artifactHide?: string } } } | undefined;
        const at = msg?.toolCallId ? toolAt.get(msg.toolCallId) : undefined;
        if (at === undefined) break;
        const item = items[at] as Extract<ChatItem, { kind: "tool" }>;
        const output = tail(textOf(msg?.content));
        const status: ToolStatus = msg?.details?.cortex?.blocked ? "blocked" : msg?.isError ? "error" : "done";
        items[at] = { ...item, status, output: output || undefined, durationMs: msg?.durationMs };
        const artifact = msg?.details?.cortex?.artifact as (Omit<Extract<ChatItem, { kind: "artifact" }>, "kind" | "id" | "key"> & { key?: string }) | undefined;
        if (artifact) {
          const id = `${entry.id}:artifact`;
          // Artifacts rendered before keys existed are keyed by their card id, which is also what a hide recorded for them targets.
          const key = artifact.key ?? id;
          const title = artifact.title ?? titleByKey.get(key);
          if (title !== undefined) titleByKey.set(key, title);
          items.push({ kind: "artifact", ...artifact, id, key, ...(title !== undefined ? { title } : {}) });
        }
        if (msg?.details?.cortex?.artifactHide) hide(msg.details.cortex.artifactHide);
        break;
      }
      case "pi.compaction": {
        const msg = model?.[0] as { content?: unknown } | undefined;
        items.push({ kind: "summary", id: String(entry.id), text: textOf(msg?.content) });
        break;
      }
      case APPROVAL_REQUEST: {
        const d = entry.data as unknown as ApprovalRequestData;
        requests.set(d.approvalId, { index: items.length, data: d });
        items.push({ kind: "approval", id: String(entry.id), approvalId: d.approvalId, tool: d.tool, args: d.args, reason: d.reason, secrets: d.secrets, state: "pending" });
        break;
      }
      case APPROVAL_DECISION: {
        const d = entry.data as unknown as ApprovalDecisionData;
        const req = requests.get(d.approvalId);
        if (req) items[req.index] = { ...(items[req.index] as Extract<ChatItem, { kind: "approval" }>), state: d.answer === "approve" ? "approved" : "rejected" };
        break;
      }
      case ARTIFACT_HIDE:
        hide((entry.data as unknown as ArtifactHideData).target);
        break;
      case ARTIFACT_RENAME: {
        const d = entry.data as unknown as ArtifactRenameData;
        titleByKey.set(d.target, d.title);
        items.forEach((it, i) => {
          if (it.kind === "artifact" && it.key === d.target) items[i] = { ...it, title: d.title };
        });
        break;
      }
      case NOTE: {
        const d = entry.data as unknown as NoteData;
        items.push({ kind: "note", id: String(entry.id), text: d.text, tone: d.tone });
        break;
      }
    }
  }

  const live = (view.docs["pi.live"] ?? {}) as {
    run?: unknown;
    generation?: { message?: { content?: Block[] }; retry?: { error: string } };
    tools?: { callId: string; status: string; output?: string }[];
  };
  const running = Boolean(live.run);

  // The response being written, then the output of tools that are still working.
  const partial = live.generation?.message?.content ?? [];
  partial.forEach((b, i) => {
    const id = `live:${i}`;
    if (b.type === "thinking" && b.thinking) items.push({ kind: "reasoning", id, text: b.thinking, streaming: true });
    else if (b.type === "text" && b.text) items.push({ kind: "assistant", id, text: b.text, streaming: true });
    else if (b.type === "toolCall" && b.id && !toolAt.has(b.id)) {
      toolAt.set(b.id, items.length);
      items.push({ kind: "tool", id: b.id, name: b.name ?? "tool", args: b.arguments ?? {}, status: "running", secrets: secretsOf(b.arguments) });
    }
  });
  for (const slot of live.tools ?? []) {
    const at = toolAt.get(slot.callId);
    if (at === undefined) continue;
    const item = items[at] as Extract<ChatItem, { kind: "tool" }>;
    if (item.status === "running" && slot.output) items[at] = { ...item, output: tail(slot.output) };
  }
  if (live.generation?.retry) items.push({ kind: "note", id: "live:retry", text: `Retrying the model request: ${live.generation.retry.error}`, tone: "warn" });

  // A call with no result and no run left to produce one was cut off.
  if (!running) {
    items.forEach((it, i) => {
      if (it.kind === "tool" && it.status === "running") items[i] = { ...it, status: "interrupted" };
    });
  }

  // An artifact is replaced when a later one carries the same key; derived here so a rewound newer version leaves the older current.
  const latestByKey = new Map<string, string>();
  const shown = items.filter((it) => !hidden.has(it));
  for (const it of shown) if (it.kind === "artifact") latestByKey.set(it.key, it.id);
  items.splice(0, items.length, ...shown.map((it) => (it.kind === "artifact" && latestByKey.get(it.key) !== it.id ? { ...it, supersededBy: latestByKey.get(it.key) } : it)));

  const decided = new Set<string>();
  for (const it of items) if (it.kind === "approval" && it.state !== "pending") decided.add(it.approvalId);
  const pendingApproval = items.some((it) => it.kind === "approval" && it.state === "pending");

  let status: SessionStatus;
  if (running) status = "RUNNING";
  else if (pendingApproval) status = "WAITING_FOR_CONFIRMATION";
  else if (!sawUser) status = "IDLE";
  else if (lastStop === "error") status = "ERROR";
  else status = "FINISHED";

  // A run that ended on the user's message, on thinking, or on a command with no answer after it did not finish:
  // the process stopped or the model could not be reached. Stopping on purpose and report_blocked end this way too.
  const last = items.at(-1);
  if (status === "FINISHED" && last) {
    const unanswered =
      last.kind === "user" ||
      last.kind === "reasoning" ||
      (last.kind === "tool" && last.name !== "report_blocked" && !/was aborted/.test(last.output ?? ""));
    if (unanswered) {
      status = "ERROR";
      lastError = "The run stopped before the agent answered.";
    }
  }

  const inbox = (view.docs["pi.inbox"] ?? {}) as { items?: { id: string; mode: string; content?: unknown }[] };
  const queued = (inbox.items ?? []).filter((q) => q.mode !== "write").map((q) => ({ id: q.id, text: splitAttachments(textOf(q.content)).text }));

  const usageDoc = (view.docs["pi.usage"] ?? {}) as { models?: Record<string, { input?: number; cacheRead?: number; cacheWrite?: number; output?: number; cost?: { total?: number } }> };
  let inputTokens = 0, outputTokens = 0, costUsd = 0;
  for (const u of Object.values(usageDoc.models ?? {})) {
    inputTokens += (u.input ?? 0) + (u.cacheRead ?? 0) + (u.cacheWrite ?? 0);
    outputTokens += u.output ?? 0;
    costUsd += u.cost?.total ?? 0;
  }

  return {
    sessionId: opts.sessionId,
    status,
    items,
    queued,
    usage: { inputTokens, outputTokens, costUsd },
    ...(contextTokens !== undefined ? { contextTokens } : {}),
    ...(opts.contextWindow ? { contextWindow: opts.contextWindow } : {}),
    ...(status === "ERROR" && lastError ? { error: lastError } : {}),
  };
}
