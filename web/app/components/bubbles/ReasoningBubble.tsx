import { cn } from "../../lib/cn.ts";
import type { ReasoningBubbleData } from "../../lib/chatReducer/bubbles.ts";

// Collapsed once finished; held open while streaming so it reads as live thinking.
export function ReasoningBubble({ text, streaming, elapsedSeconds }: ReasoningBubbleData) {
  const label = streaming ? "Thinking…" : `Thought for ${Math.max(1, Math.round(elapsedSeconds ?? 0))}s`;
  return (
    <details
      className="max-w-[80%] self-start rounded-xl border border-border/60 bg-muted/30 px-3 py-2 text-xs text-muted-foreground"
      open={streaming}
    >
      <summary className={cn("cursor-pointer select-none font-medium", streaming && "animate-pulse")}>{label}</summary>
      <div className="mt-1.5 max-h-60 overflow-auto whitespace-pre-wrap border-t border-border/40 pt-1.5 font-mono text-[11px] leading-relaxed">
        {text}
      </div>
    </details>
  );
}
