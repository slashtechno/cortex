import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "../lib/cn.ts";

const API_URL = import.meta.env.VITE_API_URL ?? "";

export interface BubbleAttachment {
  filename: string;
  relPath: string;
  kind: "image" | "pdf" | "text" | "other";
  size: number;
}

export interface Bubble {
  role: "user" | "assistant";
  text: string;
  streaming?: boolean;
  attachments?: BubbleAttachment[];
}

export function MessageBubble({ role, text, streaming, attachments }: Bubble) {
  return (
    <div
      className={cn(
        "max-w-[80%] rounded-lg px-3 py-2 text-sm",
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
                src={`${API_URL}/api/attachments/${a.relPath}`}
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
