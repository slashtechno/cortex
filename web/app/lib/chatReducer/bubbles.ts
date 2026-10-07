import type { ArtifactKind, AttachmentMeta, EventPayload } from "@cortex/shared";

// The seq of a bubble's originating event is its React key and the target of edit/retry.
interface BubbleBase {
  seq: number;
  // Set on bubbles of the last turn: the seq of the user.message that started it. Retry always
  // targets that seq, whichever bubble in the turn is clicked.
  retryTargetSeq?: number | null;
  onRetry?: (targetSeq: number) => void;
}

export interface ToolBubble extends BubbleBase {
  role: "tool";
  callId: string;
  toolName: string;
  args: unknown;
  result?: unknown;
  isError?: boolean;
  status: "running" | "done";
  approvalDecision?: "approved" | "denied";
}

export type MessageOrigin = NonNullable<Extract<EventPayload, { type: "user.message" }>["source"]>;

export interface MessageBubbleData extends BubbleBase {
  role: "user" | "assistant";
  text: string;
  streaming?: boolean;
  attachments?: AttachmentMeta[];
  // The remaining fields apply to role "user" only, except `usage`.
  editable?: boolean;
  onEdit?: (seq: number, text: string) => void;
  // Sent while the session was already RUNNING, steering the in-flight turn.
  interrupted?: boolean;
  // Absent means "user". Anything else renders as a system notice with no edit affordance.
  origin?: MessageOrigin;
  lateBy?: string;
  /** Assistant only. */
  usage?: { inputTokens?: number; outputTokens?: number; totalTokens?: number };
}

/** A fact about the log (compaction, interruption, background process), not a message. */
export interface DividerBubbleData extends BubbleBase {
  role: "divider";
  label: string;
  detail?: string;
}

/** A blocked-host request from the sandbox proxy; `decision` is absent until the user answers. */
export interface EgressBubbleData extends BubbleBase {
  role: "egress";
  host: string;
  port: number;
  decision?: "session" | "always" | "reject";
}

export interface ErrorBubbleData extends BubbleBase {
  role: "error";
  message: string;
  retryable?: boolean;
}

export interface ArtifactData {
  kind: ArtifactKind;
  title?: string;
  content?: string;
  path?: string;
}

export interface ArtifactBubble extends ArtifactData, BubbleBase {
  role: "artifact";
}

export interface ReasoningBubbleData extends BubbleBase {
  role: "reasoning";
  text: string;
  streaming?: boolean;
  elapsedSeconds?: number;
}

export type Bubble = MessageBubbleData | ToolBubble | ArtifactBubble | ReasoningBubbleData | DividerBubbleData | ErrorBubbleData | EgressBubbleData;
