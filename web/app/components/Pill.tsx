import type { ReactNode } from "react";
import { cn } from "../lib/cn.ts";
import { Dot } from "./Dot.tsx";

/** A small label with an optional coloured dot. `dot` is a Tailwind background class such as `bg-success`. */
export function Pill({
  dot,
  ring,
  icon,
  className,
  children,
  title,
}: {
  dot?: string;
  // Pulses the dot's ring, for a run in progress.
  ring?: boolean;
  // Shown before the label and never truncated.
  icon?: ReactNode;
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
      {dot && <Dot color={dot} pulse={ring} className="size-1.5" />}
      {icon}
      <span className="truncate">{children}</span>
    </span>
  );
}
