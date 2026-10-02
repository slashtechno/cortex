import type { DividerBubbleData } from "../../lib/chatReducer/bubbles.ts";

function Rule({ label }: { label: string }) {
  return (
    <>
      <div className="h-px flex-1 bg-border" />
      <span className="shrink-0">{label}</span>
      <div className="h-px flex-1 bg-border" />
    </>
  );
}

// A labeled rule, not a chat bubble. The detail (e.g. a compaction summary) is collapsed.
export function DividerBubble({ label, detail }: DividerBubbleData) {
  if (!detail) {
    return (
      <div className="flex w-full items-center gap-2 self-stretch py-1 text-[11px] text-muted-foreground">
        <Rule label={label} />
      </div>
    );
  }
  return (
    <details className="w-full self-stretch py-1 text-[11px] text-muted-foreground">
      <summary className="flex cursor-pointer select-none items-center gap-2">
        <Rule label={label} />
      </summary>
      <p className="mt-1 whitespace-pre-wrap break-words text-center">{detail}</p>
    </details>
  );
}
