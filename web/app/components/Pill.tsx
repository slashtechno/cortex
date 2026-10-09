import type { ReactNode } from "react";
import { cn } from "../lib/cn.ts";

/** A small label with an optional coloured dot. `dot` is a Tailwind background class such as `bg-success`. */
export function Pill({
  dot,
  ring,
  className,
  children,
  title,
}: {
  dot?: string;
  // Pulses the dot's ring, for a run in progress.
  ring?: boolean;
  className?: string;
  children: ReactNode;
  title?: string;
}) {
  return (
    <span
      title={title}
      className={cn(
        "inline-flex h-5 max-w-full items-center gap-1.5 rounded-full border bg-card px-2 text-[11px] font-medium whitespace-nowrap text-card-foreground",
        className
      )}
    >
      {dot && <span className={cn("size-1.5 shrink-0 rounded-full", dot, ring && "animate-ring-pulse")} />}
      <span className="truncate">{children}</span>
    </span>
  );
}
