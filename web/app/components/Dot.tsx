import { cn } from "../lib/cn.ts";

/** A status dot. `color` is a Tailwind background class such as `bg-success`; `pulse` rings it for work in progress. */
export function Dot({ color, pulse, label, className }: { color: string; pulse?: boolean; label?: string; className?: string }) {
  return (
    <span
      {...(label ? { role: "img", "aria-label": label, title: label } : { "aria-hidden": true })}
      className={cn("size-2 shrink-0 rounded-full", color, pulse && "animate-ring-pulse", className)}
    />
  );
}
