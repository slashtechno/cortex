import { AlertTriangle } from "lucide-react";
import type { ErrorBubbleData } from "../../lib/chatReducer/bubbles.ts";
import { RetryButton } from "./RetryButton.tsx";

export function ErrorBubble({ message, retryable, retryTargetSeq, onRetry }: ErrorBubbleData) {
  return (
    <div className="group flex max-w-[80%] items-start gap-1.5 self-start rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
      <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
      <span className="flex-1">{message}</span>
      {retryable && retryTargetSeq != null && onRetry && <RetryButton targetSeq={retryTargetSeq} onRetry={onRetry} />}
    </div>
  );
}
