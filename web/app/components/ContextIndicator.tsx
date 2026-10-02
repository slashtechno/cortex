import { useEffect, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { api } from "../lib/api.ts";
import { cn } from "../lib/cn.ts";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover.tsx";
import { Tooltip, TooltipTrigger, TooltipContent } from "./ui/tooltip.tsx";

interface ContextCategory {
  key: string;
  label: string;
  tokens: number;
  count: number;
}

interface ContextBreakdown {
  contextLength: number | null;
  reserveTokens: number;
  usedTokens: number;
  usedIsActual: boolean;
  freeTokens: number | null;
  messages: ContextCategory;
  tools: ContextCategory;
  toolsByCategory: ContextCategory[];
  system: ContextCategory;
}

function formatK(n: number): string {
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
}

const SEGMENT_COLOR: Record<string, string> = {
  messages: "bg-sky-500",
  tools: "bg-amber-500",
  system: "bg-violet-500",
  reserve: "bg-muted-foreground/40",
  free: "bg-muted",
};

// Ring color escalates as headroom shrinks — same intent as the over-budget warning
// messages.ts logs server-side, just visible before a turn actually fails.
function ringColor(pct: number): string {
  if (pct >= 90) return "text-destructive";
  if (pct >= 70) return "text-warning";
  return "text-primary";
}

// Fetched on mount and whenever the session finishes a turn (`sessionStatus` in the dependency
// list) — this backs an always-visible ring, not something gated behind a popover being open, so
// it can't rely on an `open` flag the way a lazily-fetched panel would.
function useContextBreakdown(sessionId: string, sessionStatus: string) {
  const [data, setData] = useState<ContextBreakdown | null>(null);
  useEffect(() => {
    api.sessions[":id"].context.$get({ param: { id: sessionId } }).then(async (r) => {
      if (r.ok) setData((await r.json()) as ContextBreakdown);
    });
  }, [sessionId, sessionStatus]);
  return data;
}

function Row({ colorKey, label, tokens, contextLength }: { colorKey: string; label: string; tokens: number; contextLength: number }) {
  return (
    <div className="flex items-center justify-between">
      <span className="flex items-center gap-1.5">
        <span className={cn("h-2 w-2 shrink-0 rounded-full", SEGMENT_COLOR[colorKey])} />
        {label}
      </span>
      <span className="tabular-nums text-muted-foreground">
        {formatK(tokens)} · {Math.round((tokens / contextLength) * 100)}%
      </span>
    </div>
  );
}

function ContextBreakdownDetail({ data }: { data: ContextBreakdown }) {
  const [toolsExpanded, setToolsExpanded] = useState(false);
  const contextLength = data.contextLength!;
  const { reserveTokens, usedTokens, freeTokens, messages, tools, toolsByCategory, system, usedIsActual } = data;
  const pct = Math.min(100, Math.round((usedTokens / contextLength) * 100));

  return (
    <div className="flex flex-col gap-2 text-xs">
      <div className="flex items-center justify-between">
        <h3 className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Context window</h3>
        <span className="tabular-nums text-muted-foreground">
          {formatK(usedTokens)} / {formatK(contextLength)} ({pct}%)
        </span>
      </div>

      <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-muted">
        <div className={SEGMENT_COLOR.messages} style={{ width: `${(messages.tokens / contextLength) * 100}%` }} />
        <div className={SEGMENT_COLOR.tools} style={{ width: `${(tools.tokens / contextLength) * 100}%` }} />
        <div className={SEGMENT_COLOR.system} style={{ width: `${(system.tokens / contextLength) * 100}%` }} />
        <div className={SEGMENT_COLOR.reserve} style={{ width: `${(reserveTokens / contextLength) * 100}%` }} />
      </div>

      <Row colorKey="messages" label="Messages" tokens={messages.tokens} contextLength={contextLength} />
      <Row colorKey="system" label="System prompt" tokens={system.tokens} contextLength={contextLength} />

      <div>
        <button className="flex w-full items-center justify-between" onClick={() => setToolsExpanded(!toolsExpanded)}>
          <span className="flex items-center gap-1.5">
            <span className={cn("h-2 w-2 shrink-0 rounded-full", SEGMENT_COLOR.tools)} />
            Tools ({tools.count})
            {toolsExpanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
          </span>
          <span className="tabular-nums text-muted-foreground">
            {formatK(tools.tokens)} · {Math.round((tools.tokens / contextLength) * 100)}%
          </span>
        </button>
        {toolsExpanded && (
          <div className="ml-3.5 mt-1 flex flex-col gap-1 border-l border-border pl-2">
            {toolsByCategory.map((t) => (
              <div key={t.key} className="flex items-center justify-between text-muted-foreground">
                <span className="truncate">
                  {t.label} ({t.count})
                </span>
                <span className="tabular-nums">{formatK(t.tokens)}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      <Row colorKey="reserve" label="Reserved for output and compaction headroom" tokens={reserveTokens} contextLength={contextLength} />
      {freeTokens !== null && <Row colorKey="free" label="Free space" tokens={freeTokens} contextLength={contextLength} />}

      {!usedIsActual && (
        <p className="text-muted-foreground">Estimated from rebuilt history — no completed turn yet to read exact usage from.</p>
      )}
    </div>
  );
}

const RING_RADIUS = 8;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

// Always-visible radial usage indicator next to the composer's Send button — its own popover
// trigger, independent of ChatControls' model-settings popover, matching how Claude Code itself
// separates "what model" from "how much context is left" into two distinct controls.
export function ContextRing({ sessionId, sessionStatus }: { sessionId: string; sessionStatus: string }) {
  const data = useContextBreakdown(sessionId, sessionStatus);
  const [open, setOpen] = useState(false);

  if (!data || data.contextLength === null) return null;

  const pct = Math.min(100, Math.round((data.usedTokens / data.contextLength) * 100));
  const offset = RING_CIRCUMFERENCE * (1 - pct / 100);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <button
              className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-md hover:bg-muted", ringColor(pct))}
              aria-label={`Context window ${pct}% used`}
            >
              <svg width="20" height="20" viewBox="0 0 20 20" className="-rotate-90">
                <circle cx="10" cy="10" r={RING_RADIUS} fill="none" stroke="currentColor" strokeOpacity="0.2" strokeWidth="2.5" />
                <circle
                  cx="10"
                  cy="10"
                  r={RING_RADIUS}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeDasharray={RING_CIRCUMFERENCE}
                  strokeDashoffset={offset}
                  strokeLinecap="round"
                />
              </svg>
            </button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent>Context window: {pct}% used</TooltipContent>
      </Tooltip>
      <PopoverContent className="w-72">
        <ContextBreakdownDetail data={data} />
      </PopoverContent>
    </Popover>
  );
}
