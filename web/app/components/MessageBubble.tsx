import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "../lib/cn.ts";
import { ArtifactCard, type ArtifactData } from "./ArtifactCard.tsx";

const API_URL = import.meta.env.VITE_API_URL ?? "";

export interface BubbleAttachment {
  filename: string;
  relPath: string;
  kind: "image" | "pdf" | "text" | "other";
  size: number;
}

export interface ToolBubble {
  role: "tool";
  callId: string;
  toolName: string;
  args: unknown;
  result?: unknown;
  isError?: boolean;
  status: "running" | "done";
}

export interface MessageBubbleData {
  role: "user" | "assistant";
  text: string;
  streaming?: boolean;
  attachments?: BubbleAttachment[];
}

export interface ArtifactBubble extends ArtifactData {
  role: "artifact";
}

export type Bubble = MessageBubbleData | ToolBubble | ArtifactBubble;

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
export function ToolCallBubble({ toolName, args, result, isError, status }: ToolBubble) {
  return (
    <div
      className={cn(
        "max-w-[80%] self-start rounded-xl border px-3 py-2 text-xs",
        isError ? "border-destructive/40 bg-destructive/10" : "border-border bg-muted/50"
      )}
    >
      <details>
        <summary className="cursor-pointer select-none break-all font-mono text-muted-foreground">
          {status === "running" ? "⋯" : isError ? "✗" : "✓"} {toolName}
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
    </div>
  );
}

export function MessageBubble(b: Bubble & { sessionId: string }) {
  if (b.role === "tool") return <ToolCallBubble {...b} />;
  if (b.role === "artifact") return <ArtifactCard {...b} />;
  const { role, text, streaming, attachments, sessionId } = b;
  return (
    <div
      className={cn(
        "max-w-[80%] rounded-2xl px-4 py-2.5 text-sm shadow-sm transition-opacity",
        role === "user" ? "self-end bg-accent text-accent-foreground" : "self-start bg-muted text-foreground",
        streaming && "opacity-70"
      )}
    >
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
  );
}
