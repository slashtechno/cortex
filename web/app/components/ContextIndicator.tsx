import { useEffect, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { api } from "../lib/api.ts";
import { cn } from "../lib/cn.ts";
import { SectionLabel } from "./SectionLabel.tsx";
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

const pctOf = (tokens: number, contextLength: number) => Math.round((tokens / contextLength) * 100);

const SEGMENT_COLOR: Record<string, string> = {
  messages: "bg-sky-500",
  tools: "bg-amber-500",
  system: "bg-violet-500",
  reserve: "bg-muted-foreground/40",
  free: "bg-muted",
};

// Escalates as headroom shrinks, before a turn actually fails.
function ringColor(pct: number): string {
  if (pct >= 90) return "text-destructive";
  if (pct >= 70) return "text-warning";
  return "text-primary";
}

// Refetched on mount and on every status change: the ring is always visible, not behind a popover.
function useContextBreakdown(sessionId: string, sessionStatus: string) {
  const [data, setData] = useState<ContextBreakdown | null>(null);
  useEffect(() => {
    let cancelled = false;
    api.sessions[":id"].context
      .$get({ param: { id: sessionId } })
      .then(async (r) => {
        if (r.ok && !cancelled) setData((await r.json()) as ContextBreakdown);
      })
      .catch(() => {
        // Offline: keep the last known usage; the ring is advisory.
      });
    return () => {
      cancelled = true;
    };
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
        {formatK(tokens)} · {pctOf(tokens, contextLength)}%
      </span>
    </div>
  );
}

function ContextBreakdownDetail({ data, contextLength }: { data: ContextBreakdown; contextLength: number }) {
  const [toolsExpanded, setToolsExpanded] = useState(false);
  const { reserveTokens, usedTokens, freeTokens, messages, tools, toolsByCategory, system, usedIsActual } = data;
  const pct = Math.min(100, pctOf(usedTokens, contextLength));

  return (
    <div className="flex flex-col gap-2 text-xs">
      <div className="flex items-center justify-between">
        <SectionLabel>Context window</SectionLabel>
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
            {formatK(tools.tokens)} · {pctOf(tools.tokens, contextLength)}%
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

// Radial usage indicator next to Send, with its own popover separate from ChatControls'.
export function ContextRing({ sessionId, sessionStatus }: { sessionId: string; sessionStatus: string }) {
  const data = useContextBreakdown(sessionId, sessionStatus);
  const [open, setOpen] = useState(false);

  if (!data || data.contextLength === null) return null;

  const pct = Math.min(100, pctOf(data.usedTokens, data.contextLength));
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
        <ContextBreakdownDetail data={data} contextLength={data.contextLength} />
      </PopoverContent>
    </Popover>
  );
}
