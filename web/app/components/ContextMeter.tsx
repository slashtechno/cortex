import { useState } from "react";
import { toast } from "sonner";
import type { ChatView } from "@cortex/shared";
import { compactChat } from "../lib/chatActions.ts";
import { Button } from "./ui/button.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover.tsx";

const fmt = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k` : String(n));

/** How full the model's context window is, with the manual compact action. */
export function ContextMeter({ sessionId, view }: { sessionId: string; view: ChatView }) {
  const [busy, setBusy] = useState(false);
  const used = view.contextTokens;
  const window = view.contextWindow;
  if (used === undefined) return null;
  const fraction = window ? Math.min(1, used / window) : undefined;
  const working = view.status === "RUNNING" || view.status === "WAITING_FOR_CONFIRMATION";

  async function compact() {
    setBusy(true);
    const res = await compactChat(sessionId);
    setBusy(false);
    if (res) toast.success("Earlier messages were summarized");
  }

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button" aria-label="Context window" className="focus-ring flex h-8 items-center gap-2 rounded-md border px-2 text-xs text-muted-foreground hover:bg-muted">
          <span className="relative h-1.5 w-10 overflow-hidden rounded-full bg-muted">
            <span
              className={fraction !== undefined && fraction > 0.85 ? "absolute inset-y-0 left-0 bg-warning" : "absolute inset-y-0 left-0 bg-primary"}
              style={{ width: `${Math.round((fraction ?? 0) * 100)}%` }}
            />
          </span>
          <span className="tabular-nums">{fraction !== undefined ? `${Math.round(fraction * 100)}%` : fmt(used)}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent className="grid gap-2 text-sm">
        <p>
          <span className="font-medium tabular-nums">{used.toLocaleString()}</span> tokens in the latest request
          {window ? <> of a {window.toLocaleString()} token window.</> : "."}
        </p>
        <p className="text-xs text-muted-foreground">Older messages are summarized on their own when the window fills. Compacting now does it early.</p>
        <Button size="sm" variant="outline" disabled={busy || working} onClick={() => void compact()}>
          {busy ? "Compacting…" : "Compact now"}
        </Button>
        {working && <p className="text-xs text-muted-foreground">Available when the agent is not working.</p>}
      </PopoverContent>
    </Popover>
  );
}
