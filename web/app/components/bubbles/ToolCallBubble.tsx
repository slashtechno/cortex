import { Check, Loader2, X } from "lucide-react";
import { cn } from "../../lib/cn.ts";
import { formatValue } from "../../lib/formatValue.ts";
import type { ToolBubble } from "../../lib/chatReducer/bubbles.ts";
import { CodeBlock } from "../CodeBlock.tsx";
import { RetryButton } from "./RetryButton.tsx";

// Collapsed by default: args and results can be large (page snapshots, screenshots), and usually
// the reader only needs to know the call happened.
export function ToolCallBubble({ toolName, args, result, isError, status, retryTargetSeq, onRetry, approvalDecision }: ToolBubble) {
  const argsText = formatValue(args);
  return (
    <div
      className={cn(
        "group flex max-w-[80%] items-start gap-1.5 self-start rounded-xl border px-3 py-2 text-xs",
        isError ? "border-destructive/40 bg-destructive/10" : "border-border bg-muted/50"
      )}
    >
      <details className="flex-1">
        <summary className="flex cursor-pointer select-none items-center gap-1 break-all font-mono text-muted-foreground">
          {status === "running" ? (
            <Loader2 className="size-3 animate-spin" />
          ) : isError ? (
            <X className="size-3" />
          ) : (
            <Check className="size-3" />
          )}
          {toolName}
          {argsText && <span className="ml-1 font-normal opacity-70">{argsText.slice(0, 80)}</span>}
          {approvalDecision && (
            <span
              className={cn(
                "ml-1 rounded px-1 py-0.5 text-[10px] font-medium uppercase tracking-wide",
                approvalDecision === "approved" ? "bg-primary/15 text-primary" : "bg-destructive/15 text-destructive"
              )}
            >
              {approvalDecision}
            </span>
          )}
        </summary>
        <div className="mt-1 space-y-1">
          {argsText && <CodeBlock>{argsText}</CodeBlock>}
          {status === "done" && <CodeBlock>{formatValue(result)}</CodeBlock>}
        </div>
      </details>
      {retryTargetSeq != null && onRetry && <RetryButton targetSeq={retryTargetSeq} onRetry={onRetry} />}
    </div>
  );
}
