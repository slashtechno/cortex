// One tool call as one mono line; the chevron opens its arguments and output.
import { useId, useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "cn";
import type { ToolItem } from "@cortex/shared";
import { duration, elapsed, toolSubject } from "../lib/format.ts";
import { Entry, Measure } from "./Entry.tsx";
import type { State } from "./Status.tsx";

export const toolState = (t: ToolItem): State =>
  t.state === "running" ? "running" : t.state === "waiting" ? "waiting" : t.state === "error" ? "failed" : t.state === "ok" ? "done" : "idle";

/** What the right edge says: the time taken, or what happened instead. */
function outcome(t: ToolItem): string {
  if (t.decision === "denied") return "Denied";
  if (t.decision === "expired") return "Not run";
  if (t.maybeRan) return "May have run";
  if (t.state === "waiting") return "Waiting for you";
  if (t.state === "queued") return t.decision === "approved" ? "Approved" : "Queued";
  if (t.state === "running") return "Running";
  const ms = elapsed(t);
  return ms === null ? (t.state === "error" ? "Failed" : "") : duration(ms);
}

/** A body that opens with grid-template-rows 0fr to 1fr. */
export function Disclosure({ open, id, children }: { open: boolean; id: string; children: ReactNode }) {
  return (
    <div id={id} className={cn("grid transition-[grid-template-rows] duration-[var(--dur-fast)] ease-[var(--ease-out)]", open ? "grid-rows-[1fr]" : "grid-rows-[0fr]")} inert={!open}>
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  );
}

export function ToolArgs({ item }: { item: ToolItem }) {
  const a = item.args;
  if (item.tool === "bash") return <Block label="command">{String(a.command ?? "")}</Block>;
  if (item.tool === "write") return <Block label={`content · ${String(a.path ?? "")}`}>{String(a.content ?? "")}</Block>;
  if (item.tool === "edit")
    return (
      <Block label={String(a.path ?? "")}>
        <span className="text-fail">{prefix("- ", String(a.old_text ?? ""))}</span>
        {"\n"}
        <span className="text-ok">{prefix("+ ", String(a.new_text ?? ""))}</span>
      </Block>
    );
  return <Block label="arguments">{JSON.stringify(a, null, 2)}</Block>;
}

const prefix = (p: string, text: string) => text.split("\n").map((l) => p + l).join("\n");

export function Block({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="mt-2">
      <p className="font-mono text-1 text-ink-3">{label}</p>
      <pre className="mt-1 max-h-72 overflow-auto rounded-1 border border-rule bg-paper-sunk px-2.5 py-2 font-mono text-1 leading-relaxed whitespace-pre-wrap break-words text-ink-2">{children}</pre>
    </div>
  );
}

export function ToolLine({ item, live, bare = false }: { item: ToolItem; live?: string; bare?: boolean }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const line = (
    <div>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
        className="press -mx-1.5 flex min-h-[calc(var(--row)-8px)] w-[calc(100%+0.75rem)] items-center gap-2 rounded-1 px-1.5 text-left font-mono text-2"
      >
        <ChevronRight size={14} strokeWidth={1.75} aria-hidden className={cn("shrink-0 text-ink-3 transition-transform duration-[var(--dur-fast)] ease-[var(--ease-out)]", open && "rotate-90")} />
        <span className="shrink-0 text-ink">{item.tool}</span>
        <span className="min-w-0 flex-1 truncate text-ink-2">{toolSubject(item)}</span>
        <Measure>
          <span className={cn(item.state === "waiting" && "text-signal-ink", (item.maybeRan || item.decision === "denied") && "text-fail")}>{outcome(item)}</span>
        </Measure>
      </button>
      {item.state === "running" && live && !open && (
        <pre className="mt-1 mb-1 max-h-28 overflow-hidden font-mono text-1 leading-relaxed whitespace-pre-wrap break-words text-ink-3">{live.split("\n").slice(-6).join("\n")}</pre>
      )}
      <Disclosure open={open} id={id}>
        <div className="pb-2">
          <ToolArgs item={item} />
          {item.maybeRan && <p className="mt-2 text-2 text-fail">Cortex restarted while this ran. It may or may not have finished.</p>}
          {(item.output || live) && <Block label="output">{item.output ?? live}</Block>}
          {item.gate && <p className="mt-2 font-mono text-1 text-ink-3">gate · {item.gate.by} · {item.gate.reason}</p>}
        </div>
      </Disclosure>
    </div>
  );
  return bare ? line : <Entry state={toolState(item)} className="[&>div:last-child]:pb-1">{line}</Entry>;
}
