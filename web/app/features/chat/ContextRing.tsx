import { useState } from "react";
import type { ChatView } from "@cortex/shared";
import { cn } from "../../lib/cn.ts";
import { Popover, PopoverContent, PopoverTrigger } from "../../components/ui/popover.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../components/ui/tooltip.tsx";
import { ContextDetails, formatTokens } from "./ContextDetails.tsx";

const RADIUS = 8;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

// Changes colour as the window fills, ahead of a request failing.
const toneFor = (percent: number) => (percent >= 90 ? "text-destructive" : percent >= 70 ? "text-warning" : "text-primary");

/** How full the model's context window is, as a ring that opens the details. */
export function ContextRing({ sessionId, view, working, className }: { sessionId: string; view: ChatView; working: boolean; className?: string }) {
  const [open, setOpen] = useState(false);
  const used = view.contextTokens;
  if (used === undefined) return null;

  const percent = view.contextWindow ? Math.min(100, Math.round((used / view.contextWindow) * 100)) : 0;
  const summary = view.contextWindow ? `Context window: ${percent}% used` : `Context window: ${formatTokens(used)} tokens`;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label={summary}
              className={cn("focus-ring grid size-8 shrink-0 place-items-center rounded-md hover:bg-muted", toneFor(percent), className)}
            >
              <svg width="20" height="20" viewBox="0 0 20 20" className="-rotate-90" aria-hidden>
                <circle cx="10" cy="10" r={RADIUS} fill="none" className="stroke-muted-foreground/30" strokeWidth="2.5" />
                <circle
                  cx="10"
                  cy="10"
                  r={RADIUS}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeDasharray={CIRCUMFERENCE}
                  strokeDashoffset={CIRCUMFERENCE * (1 - percent / 100)}
                />
              </svg>
            </button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent>{summary}</TooltipContent>
      </Tooltip>
      <PopoverContent align="end" className="w-72 max-w-[calc(100vw-2rem)]">
        <ContextDetails sessionId={sessionId} refreshKey={view.contextTokens} working={working} />
      </PopoverContent>
    </Popover>
  );
}
