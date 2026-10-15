// What the web renders: Cortex's own view of one chat, independent of the agent runtime behind it.
// The runtime adapter derives it from its store; live updates and a page reload deliver the same value.

import type { ArtifactKind, AttachmentMeta, SessionStatus } from "./events.ts";

export type ToolStatus = "running" | "done" | "error" | "blocked" | "interrupted";

type ApprovalState = "pending" | "approved" | "rejected";

export type ChatItem =
  | { kind: "user"; id: string; text: string; attachments?: AttachmentMeta[]; source?: "heartbeat" | "scheduled" | "system"; lateBy?: string }
  | { kind: "assistant"; id: string; text: string; streaming: boolean }
  | { kind: "reasoning"; id: string; text: string; streaming: boolean; elapsedMs?: number }
  | { kind: "tool"; id: string; name: string; args: unknown; status: ToolStatus; output?: string; secrets?: string[]; durationMs?: number }
  | { kind: "approval"; id: string; approvalId: string; tool: string; args: unknown; reason: string; secrets?: string[]; state: ApprovalState }
  | { kind: "artifact"; id: string; artifact: ArtifactKind | "image"; title?: string; content: string; key?: string; supersededBy?: string }
  | { kind: "note"; id: string; text: string; tone: "info" | "warn" }
  | { kind: "error"; id: string; message: string; retryable?: boolean }
  | { kind: "summary"; id: string; text: string };

export interface QueuedMessage {
  id: string;
  text: string;
}

interface ChatUsage {
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

export interface ChatView {
  sessionId: string;
  status: SessionStatus;
  items: ChatItem[];
  // Messages sent while a run is working, waiting for the next boundary.
  queued: QueuedMessage[];
  usage: ChatUsage;
  // Tokens of the newest request, and the model's window when known.
  contextTokens?: number;
  contextWindow?: number;
  // Set while status is ERROR.
  error?: string;
}

// Where the newest request's tokens went. `system` and `tools` are estimates; `messages` is what remains of the exact total.
export interface ContextBreakdown {
  used?: number;
  window?: number;
  system: number;
  tools: number;
  toolCount: number;
  messages: number;
}

// The part of a view that is not the item list; sent whole with every patch.
type ChatViewMeta = Omit<ChatView, "items">;

// The stream sends only the tail that changed: the client keeps items[0..from) and appends `items`.
export interface ChatViewPatch {
  meta: ChatViewMeta;
  from: number;
  items: ChatItem[];
}

export function applyPatch(current: ChatView | null, patch: ChatViewPatch): ChatView {
  const kept = current && current.sessionId === patch.meta.sessionId ? current.items.slice(0, patch.from) : [];
  return { ...patch.meta, items: [...kept, ...patch.items] };
}

// Index of the first item that differs from `prev`, or the length of the shorter list when one extends the other.
function firstDifference(prev: ChatItem[], next: ChatItem[]): number {
  const n = Math.min(prev.length, next.length);
  for (let i = 0; i < n; i++) if (prev[i] !== next[i] && JSON.stringify(prev[i]) !== JSON.stringify(next[i])) return i;
  return n;
}

export function makePatch(prev: ChatView | null, next: ChatView): ChatViewPatch {
  const { items, ...meta } = next;
  const from = prev && prev.sessionId === next.sessionId ? firstDifference(prev.items, items) : 0;
  return { meta, from, items: items.slice(from) };
}

// Attachments travel inside the message text, so the model and the transcript agree on where the files are.
const ATTACHED_MARK = "\n\n[Attached files]\n";

export function withAttachments(text: string, paths: string[]): string {
  return paths.length ? `${text}${ATTACHED_MARK}${paths.join("\n")}` : text;
}

export function splitAttachments(text: string): { text: string; paths: string[] } {
  const at = text.lastIndexOf(ATTACHED_MARK);
  if (at === -1) return { text, paths: [] };
  return {
    text: text.slice(0, at),
    paths: text
      .slice(at + ATTACHED_MARK.length)
      .split("\n")
      .filter(Boolean),
  };
}

// The messages that follow an approval decision. The decision itself is already a line in the chat, so the view leaves these out.
export const APPROVED_FOLLOW_UP = "Approved. Run that call again exactly as before.";
export const DECLINED_FOLLOW_UP = "The user declined that call. Do not retry it; continue another way or ask what they want.";

// Messages written by the scheduler rather than the user start with a tag the view turns into a system line.
type MessageSource = "heartbeat" | "scheduled" | "system";

export function tagSource(source: MessageSource, text: string): string {
  return `[${source}] ${text}`;
}

export function splitSource(text: string): { source?: MessageSource; text: string } {
  const m = /^\[(heartbeat|scheduled|system)\] ([\s\S]*)$/.exec(text);
  return m ? { source: m[1] as MessageSource, text: m[2]! } : { text };
}
