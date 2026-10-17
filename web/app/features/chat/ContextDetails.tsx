import { useState } from "react";
import { toast } from "sonner";
import type { ContextBreakdown } from "@cortex/shared";
import { api } from "../../lib/api.ts";
import { compactChat } from "../../lib/chatActions.ts";
import { useAsyncResource } from "../../lib/useAsyncResource.ts";
import { cn } from "../../lib/cn.ts";
import { Button } from "../../components/ui/button.tsx";

export const formatTokens = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}k` : String(n));

const SEGMENTS = [
  { key: "messages", label: "Messages", color: "bg-sky-500" },
  { key: "system", label: "System prompt", color: "bg-violet-500" },
  { key: "tools", label: "Tools", color: "bg-amber-500" },
] as const;

function Row({ color, label, tokens, window }: { color: string; label: string; tokens: number; window?: number }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="flex items-center gap-1.5">
        <span className={cn("size-2 shrink-0 rounded-full", color)} />
        {label}
      </span>
      <span className="text-muted-foreground tabular-nums">
        {formatTokens(tokens)}
        {window ? ` · ${Math.round((tokens / window) * 100)}%` : ""}
      </span>
    </div>
  );
}

async function loadBreakdown(sessionId: string): Promise<ContextBreakdown> {
  const res = await api.sessions[":id"].context.$get({ param: { id: sessionId } });
  if (!res.ok) throw new Error("breakdown unavailable");
  return res.json();
}

/** The context ring's popover, mounted only while open: usage split by messages, system prompt and tools, with the manual compact action. */
export function ContextDetails({ sessionId, refreshKey, working }: { sessionId: string; refreshKey: unknown; working: boolean }) {
  const [busy, setBusy] = useState(false);
  const { data, error } = useAsyncResource(() => loadBreakdown(sessionId), sessionId, refreshKey);

  async function compact() {
    setBusy(true);
    const res = await compactChat(sessionId);
    setBusy(false);
    if (res) toast.success(((await res.json()) as { compacted: boolean }).compacted ? "Earlier messages were summarized" : "Nothing to summarize yet");
  }

  if (!data) return <p className="text-sm text-muted-foreground">{error ? "Could not load the breakdown." : "Loading…"}</p>;
  const { used = 0, window } = data;
  const free = window ? Math.max(0, window - used) : undefined;

  return (
    <div className="grid gap-3 text-xs">
      <div className="flex items-baseline justify-between">
        <span className="font-medium text-sm">Context window</span>
        <span className="text-muted-foreground tabular-nums">
          {formatTokens(used)}
          {window ? ` / ${formatTokens(window)} (${Math.min(100, Math.round((used / window) * 100))}%)` : " tokens"}
        </span>
      </div>
      {window && (
        <div className="flex h-1.5 overflow-hidden rounded-full bg-muted">
          {SEGMENTS.map((s) => (
            <div key={s.key} className={s.color} style={{ width: `${(data[s.key] / window) * 100}%` }} />
          ))}
        </div>
      )}
      <div className="grid gap-1.5">
        {SEGMENTS.map((s) => (
          <Row key={s.key} color={s.color} label={s.key === "tools" ? `Tools (${data.toolCount})` : s.label} tokens={data[s.key]} window={window} />
        ))}
        {free !== undefined && <Row color="bg-muted" label="Free" tokens={free} window={window} />}
      </div>
      <p className="text-muted-foreground">System prompt and tool sizes are estimates.</p>
      <div className="grid gap-1.5 border-t pt-3">
        <Button size="sm" variant="outline" disabled={busy || working} onClick={() => void compact()}>
          {busy ? "Compacting…" : "Compact now"}
        </Button>
        <p className="text-muted-foreground">{working ? "Available when the agent is not working." : "Summarizes earlier messages to free space."}</p>
      </div>
    </div>
  );
}
