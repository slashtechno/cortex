import { cn } from "../../lib/cn.ts";
import type { MessageBubbleData } from "../../lib/chatReducer/bubbles.ts";
import { Markdown } from "../Markdown.tsx";
import { RetryButton } from "./RetryButton.tsx";

export function AssistantBubble({ text, streaming, usage, retryTargetSeq, onRetry }: MessageBubbleData) {
  return (
    <div className="group flex max-w-[80%] items-start gap-1.5 self-start">
      <div className={cn("rounded-2xl bg-muted px-4 py-2.5 text-sm text-foreground shadow-sm transition-opacity", streaming && "opacity-70")}>
        <Markdown>{text}</Markdown>
        {usage?.totalTokens != null && (
          <div className="mt-1.5 text-[10px] text-muted-foreground/70">{usage.totalTokens.toLocaleString()} tokens</div>
        )}
      </div>
      {retryTargetSeq != null && onRetry && <RetryButton targetSeq={retryTargetSeq} onRetry={onRetry} />}
    </div>
  );
}
