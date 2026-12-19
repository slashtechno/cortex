// The pieces of a fold: a chevron that turns when open, and a body that opens with grid-template-rows 0fr to 1fr.
import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "../lib/cn.ts";

export function Chevron({ open, size = 14, className }: { open: boolean; size?: number; className?: string }) {
  return <ChevronRight size={size} strokeWidth={1.75} aria-hidden className={cn("shrink-0 transition-transform duration-[var(--dur-fast)] ease-[var(--ease-out)]", open && "rotate-90", className)} />;
}

export function Disclosure({ open, id, children }: { open: boolean; id: string; children: ReactNode }) {
  return (
    <div id={id} className={cn("grid transition-[grid-template-rows] duration-[var(--dur-fast)] ease-[var(--ease-out)]", open ? "grid-rows-[1fr]" : "grid-rows-[0fr]")} inert={!open}>
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  );
}
