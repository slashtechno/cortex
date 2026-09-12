import { useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Check, CornerUpLeft, Loader2, Pencil, RotateCcw, X } from "lucide-react";
import { cn } from "../lib/cn.ts";
import { ArtifactCard, type ArtifactData } from "./ArtifactCard.tsx";

const API_URL = import.meta.env.VITE_API_URL ?? "";

export interface BubbleAttachment {
  filename: string;
  relPath: string;
  kind: "image" | "pdf" | "text" | "other";
  size: number;
}

// Every bubble carries the seq of its originating event — used both as a stable React key
// (fixes index-keyed bubbles misattributing local state across renders) and as the target for
// edit/retry, which address a specific event, not a list position.
interface BubbleBase {
  seq: number;
  // Non-null on any bubble belonging to the last turn — the seq of the user.message that
  // started it. Retry always targets that seq, regardless of which bubble in the turn is clicked.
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
}

export interface MessageBubbleData extends BubbleBase {
  role: "user" | "assistant";
  text: string;
  streaming?: boolean;
  attachments?: BubbleAttachment[];
  // Only meaningful for role: "user" — whether the session's status allows editing right now.
  editable?: boolean;
  onEdit?: (seq: number, text: string) => void;
  // Only meaningful for role: "user" — this message landed while the session was already
  // RUNNING, i.e. it steered an in-flight turn instead of starting a fresh one.
  interrupted?: boolean;
}

export interface ArtifactBubble extends ArtifactData, BubbleBase {
  role: "artifact";
}

// The model's reasoning/thinking trace for one turn. Rendered as its own bubble (not a field on
// the assistant message bubble it precedes) so the streaming/collapse lifecycle — "Thinking…"
// while live, "Thought for Ns" once done — stays independent of whatever text or tool calls
// follow it, the same way a tool-call bubble is independent of the message around it.
export interface ReasoningBubbleData extends BubbleBase {
  role: "reasoning";
  text: string;
  streaming?: boolean;
  elapsedSeconds?: number;
}

export type Bubble = MessageBubbleData | ToolBubble | ArtifactBubble | ReasoningBubbleData;

function formatValue(v: unknown): string {
  if (v === undefined) return "";
  if (typeof v === "string") return v;
  try {
    return JSON.stringify(v, null, 2);
  } catch {
    return String(v);
  }
}

// Every tool call/result gets its own bubble — CHECKLIST.md's "every tool
// call's result is visible, not just the last one" requirement. Collapsed
// by default (<details>) since args/results can be large (full page
// snapshots, screenshots) and most of the time the reader only needs to
// confirm a call happened, not read its payload.
// Hover-revealed, icon-only — matches ToolCallBubble's own "collapsed until you ask" ethos, so
// an unused retry affordance doesn't add visual weight to every bubble in the last turn.
function RetryButton({ targetSeq, onRetry }: { targetSeq: number; onRetry: (seq: number) => void }) {
  return (
    <button
      type="button"
      title="Retry from here"
      onClick={() => onRetry(targetSeq)}
      className="opacity-0 transition-opacity group-hover:opacity-100 text-muted-foreground hover:text-foreground"
    >
      <RotateCcw className="size-3.5" />
    </button>
  );
}

export function ToolCallBubble({ toolName, args, result, isError, status, retryTargetSeq, onRetry }: ToolBubble) {
  return (
    <div
      className={cn(
        "group flex max-w-[80%] items-start gap-1.5 self-start rounded-xl border px-3 py-2 text-xs",
        isError ? "border-destructive/40 bg-destructive/10" : "border-border bg-muted/50"
      )}
    >
      <details className="flex-1">
        <summary className="flex items-center gap-1 cursor-pointer select-none break-all font-mono text-muted-foreground">
          {status === "running" ? (
            <Loader2 className="size-3 animate-spin" />
          ) : isError ? (
            <X className="size-3" />
          ) : (
            <Check className="size-3" />
          )}
          {toolName}
          {formatValue(args) && <span className="ml-1 font-normal opacity-70">{formatValue(args).slice(0, 80)}</span>}
        </summary>
        <div className="mt-1 space-y-1">
          {formatValue(args) && (
            <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-all rounded bg-background/50 p-1.5">
              {formatValue(args)}
            </pre>
          )}
          {status === "done" && (
            <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-all rounded bg-background/50 p-1.5">
              {formatValue(result)}
            </pre>
          )}
        </div>
      </details>
      {retryTargetSeq != null && onRetry && <RetryButton targetSeq={retryTargetSeq} onRetry={onRetry} />}
    </div>
  );
}

// Collapsed by default once finished (native <details>, same idiom as ToolCallBubble) — a
// reasoning trace can run long and most of the time the reader only wants to know the agent
// thought before acting, not re-read the trace. Held open while still streaming so it reads as
// "live thinking," matching the collapsible-and-labeled pattern used by Claude/ChatGPT/Devin.
export function ReasoningBubble({ text, streaming, elapsedSeconds }: ReasoningBubbleData) {
  const label = streaming
    ? "Thinking…"
    : `Thought for ${Math.max(1, Math.round(elapsedSeconds ?? 0))}s`;
  return (
    <details
      className="max-w-[80%] self-start rounded-xl border border-border/60 bg-muted/30 px-3 py-2 text-xs text-muted-foreground"
      open={streaming}
    >
      <summary className={cn("cursor-pointer select-none font-medium", streaming && "animate-pulse")}>
        {label}
      </summary>
      <div className="mt-1.5 max-h-60 overflow-auto whitespace-pre-wrap border-t border-border/40 pt-1.5 font-mono text-[11px] leading-relaxed">
        {text}
      </div>
    </details>
  );
}

export function MessageBubble(b: Bubble & { sessionId: string }) {
  if (b.role === "tool") return <ToolCallBubble {...b} />;
  if (b.role === "artifact") return <ArtifactCard {...b} />;
  if (b.role === "reasoning") return <ReasoningBubble {...b} />;
  const { role, text, streaming, attachments, sessionId, seq, editable, onEdit, retryTargetSeq, onRetry, interrupted } = b;
  const [drafting, setDrafting] = useState(false);
  const [draft, setDraft] = useState(text);

  if (drafting) {
    return (
      <div className="flex w-full max-w-[80%] flex-col gap-1 self-end">
        <textarea
          autoFocus
          rows={4}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setDraft(text);
              setDrafting(false);
            } else if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              setDrafting(false);
              if (draft.trim()) onEdit?.(seq, draft);
            }
          }}
          className="min-h-[6rem] max-h-[60vh] w-full resize-y rounded-2xl border border-border bg-background px-4 py-2.5 text-sm"
        />
        <div className="flex justify-end gap-2 text-xs text-muted-foreground">
          <button
            type="button"
            onClick={() => {
              setDraft(text);
              setDrafting(false);
            }}
          >
            Cancel
          </button>
          <button
            type="button"
            className="font-medium text-foreground"
            onClick={() => {
              setDrafting(false);
              if (draft.trim()) onEdit?.(seq, draft);
            }}
          >
            Save & resend
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      className={cn(
        "group flex max-w-[80%] items-start gap-1.5",
        role === "user" ? "self-end flex-row-reverse" : "self-start"
      )}
    >
      <div
        className={cn(
          "rounded-2xl px-4 py-2.5 text-sm shadow-sm transition-opacity",
          role === "user" ? "bg-accent text-accent-foreground" : "bg-muted text-foreground",
          streaming && "opacity-70"
        )}
      >
        {interrupted && (
          <div className="mb-1 flex items-center gap-1 text-[11px] font-medium uppercase tracking-wide opacity-70">
            <CornerUpLeft className="size-3" /> sent mid-run
          </div>
        )}
        {/* react-markdown never renders raw HTML from the source text (no
            rehype-raw plugin) — model/user text can't inject markup this way,
            only markdown syntax renders as its corresponding element. */}
        <div className="markdown">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{text}</ReactMarkdown>
        </div>
        {attachments && attachments.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2">
          {attachments.map((a) =>
            a.kind === "image" ? (
              <img
                key={a.relPath}
                src={`${API_URL}/api/sessions/${sessionId}/files/${a.relPath}`}
                alt={a.filename}
                className="h-24 w-24 rounded-md border border-border object-cover"
              />
            ) : (
              <span
                key={a.relPath}
                className="rounded-md border border-border bg-background/50 px-2 py-1 text-xs text-muted-foreground"
              >
                {a.filename}
              </span>
            )
          )}
        </div>
        )}
      </div>
      {role === "user" && editable && onEdit && (
        <button
          type="button"
          title="Edit and resend"
          onClick={() => setDrafting(true)}
          className="opacity-0 transition-opacity group-hover:opacity-100 text-muted-foreground hover:text-foreground"
        >
          <Pencil className="size-3.5" />
        </button>
      )}
      {role === "assistant" && retryTargetSeq != null && onRetry && (
        <RetryButton targetSeq={retryTargetSeq} onRetry={onRetry} />
      )}
    </div>
  );
}
