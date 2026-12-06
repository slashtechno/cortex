// One line of the log: a mono label in the margin, content in the column, state on the rail.
import type { ReactNode } from "react";
import { cn } from "../lib/cn.ts";
import { railClass, type State } from "./Status.tsx";

export function Entry({ label, state = "idle", children, className }: { label?: ReactNode; state?: State; children: ReactNode; className?: string }) {
  return (
    <div className={cn("entry grid grid-cols-[var(--margin)_minmax(0,1fr)] md:grid-cols-[var(--margin)_minmax(0,var(--measure))]", className)}>
      <div className="pt-[3px] pr-3 text-right font-mono text-1 text-ink-3 max-md:invisible">{label}</div>
      <div className={cn("relative pl-4 pb-5", railClass(state))}>
        {state === "running" && (
          <span aria-hidden className="pointer-events-none absolute inset-y-0 -left-[2px] w-[2px] overflow-hidden">
            <span className="run-mark block h-1/4 w-full bg-signal" />
          </span>
        )}
        {children}
      </div>
    </div>
  );
}

/** A right-aligned mono measurement such as a time or a token count. */
export const Measure = ({ children }: { children: ReactNode }) => <span className="font-mono text-1 text-ink-3 tabular-nums">{children}</span>;
