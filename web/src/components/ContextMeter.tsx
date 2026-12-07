// How full the model's context window is: a ring in the task header that opens the numbers and Compact now.
import { useState } from "react";
import { Popover } from "@base-ui/react/popover";
import { useQuery } from "@tanstack/react-query";
import { RECOMMENDED_LIMITS, type CompactResult, type TaskView } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { cn } from "../lib/cn.ts";
import { Button, errorText } from "./Form.tsx";
import { popup } from "./Menu.tsx";

export type Tone = "ok" | "warn" | "full";

/** Amber from 70%, red from 90%. */
export const toneFor = (percent: number): Tone => (percent >= 90 ? "full" : percent >= 70 ? "warn" : "ok");

const TONE: Record<Tone, string> = { ok: "text-ink-2", warn: "text-signal", full: "text-fail" };

const compactNumber = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
export const formatTokens = (n: number) => compactNumber.format(n).toLowerCase();

// The ring's radius in a 16 px box, leaving room for its 2 px stroke.
const R = 6;
const C = 2 * Math.PI * R;

function Ring({ percent }: { percent: number }) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" className="-rotate-90" aria-hidden>
      <circle cx="8" cy="8" r={R} fill="none" className="stroke-rule-strong" strokeWidth="2" />
      <circle cx="8" cy="8" r={R} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeDasharray={C} strokeDashoffset={C * (1 - percent / 100)} />
    </svg>
  );
}

function Line({ label, tokens, size }: { label: string; tokens: number; size: number | null }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-ink-2">{label}</span>
      <span className="font-mono text-1 text-ink-3 tabular-nums">
        {formatTokens(tokens)}
        {size ? ` · ${Math.round((tokens / size) * 100)}%` : ""}
      </span>
    </div>
  );
}

export function ContextMeter({ view, onCompact }: { view: TaskView; onCompact: () => Promise<CompactResult> }) {
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ text: string; error?: boolean } | null>(null);
  const compactAt = useQuery({ queryKey: ["settings"], queryFn: api.settings }).data?.values.compactAt ?? RECOMMENDED_LIMITS.compactAt;
  const w = view.window;
  if (!w) return null;
  const used = w.used;
  const percent = used !== null && w.size ? Math.min(100, Math.round((used / w.size) * 100)) : 0;
  const tone = toneFor(percent);
  const label = used === null ? "Context: measured at the next step" : w.size ? `Context: ${percent}% used` : `Context: ${formatTokens(used)} tokens`;
  const running = !!view.run;

  async function compact() {
    setBusy(true);
    setSaid(null);
    try {
      const r = await onCompact();
      setSaid({ text: r.compacted ? "Compacted." : (r.reason ?? "Nothing compacted.") });
    } catch (e) {
      setSaid({ text: errorText(e), error: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Popover.Root onOpenChange={(open) => open && setSaid(null)}>
      <Popover.Trigger aria-label={label} title={label} className={cn("press inline-flex size-8 shrink-0 items-center justify-center rounded-1 data-[popup-open]:bg-ink-wash", TONE[tone])}>
        <Ring percent={percent} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner sideOffset={4} align="end" collisionPadding={8} className="z-40 outline-none">
          <Popover.Popup className={cn(popup, "grid w-72 max-w-[calc(100vw-1rem)] gap-3 p-3 text-2")}>
            <div className="flex items-baseline justify-between gap-3">
              <Popover.Title className="text-3 font-medium text-ink">Context</Popover.Title>
              <span className="font-mono text-1 text-ink-3 tabular-nums">
                {used === null ? "—" : formatTokens(used)}
                {w.size ? ` / ${formatTokens(w.size)}` : ""}
                {used !== null && w.size ? ` · ${percent}%` : ""}
              </span>
            </div>
            {w.size && used !== null && (
              <div className="h-1.5 overflow-hidden rounded-full bg-ink-wash">
                <div className={cn("h-full rounded-full bg-current", TONE[tone])} style={{ width: `${percent}%` }} />
              </div>
            )}
            <div className="grid gap-1">
              <Line label="System, estimated" tokens={w.system} size={w.size} />
              <Line label="Tools, estimated" tokens={w.tools} size={w.size} />
              {used !== null && <Line label="Conversation" tokens={Math.max(0, used - w.system - w.tools)} size={w.size} />}
              {used === null && <p className="text-ink-3">Measured at the next step.</p>}
            </div>
            <p className="font-mono text-1 text-ink-3 tabular-nums">
              This task: {formatTokens(view.usage.input + view.usage.cached)} in · {formatTokens(view.usage.output)} out
            </p>
            <div className="grid gap-1.5 border-t border-rule pt-3">
              <Button disabled={busy || running} onClick={() => void compact()}>
                {busy ? "Compacting" : "Compact now"}
              </Button>
              {said ? (
                <p role={said.error ? "alert" : "status"} className={cn("text-2", said.error ? "text-fail" : "text-ink-2")}>
                  {said.text}
                </p>
              ) : (
                <p className="text-ink-3">{running ? "Available when the task is not running." : `Compacts on its own past ${compactAt}%.`}</p>
              )}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
