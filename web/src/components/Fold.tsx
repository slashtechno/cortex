// The pieces of a fold: a chevron that turns when open, and a body that opens with grid-template-rows 0fr to 1fr.
import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "../lib/cn.ts";

export function Chevron({ open, size = 14, className }: { open: boolean; size?: number; className?: string }) {
  return <ChevronRight size={size} strokeWidth={1.75} aria-hidden className={cn("shrink-0 transition-transform duration-[var(--dur-fast)] ease-[var(--ease-out)]", open && "rotate-90", className)} />;
}

/** Opens and closes the `Disclosure` whose id is `controls`. The chevron hangs in the margin, so the label starts on the column's edge. */
export function FoldButton({ open, onToggle, controls, children, className }: { open: boolean; onToggle: () => void; controls: string; children: ReactNode; className?: string }) {
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={controls}
      onClick={onToggle}
      className={cn("press -ml-3.5 inline-flex items-center gap-0.5 rounded-1 pr-1.5 text-left text-2 text-ink-3 pointer-coarse:min-h-8", className)}
    >
      <Chevron open={open} size={12} />
      <span className="min-w-0">{children}</span>
    </button>
  );
}

export function Disclosure({ open, id, children }: { open: boolean; id: string; children: ReactNode }) {
  return (
    <div id={id} className={cn("grid transition-[grid-template-rows] duration-[var(--dur-fast)] ease-[var(--ease-out)]", open ? "grid-rows-[1fr]" : "grid-rows-[0fr]")} inert={!open}>
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  );
}
