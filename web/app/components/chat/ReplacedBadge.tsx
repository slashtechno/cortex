import { cn } from "../../lib/cn.ts";

/** Marks an artifact that a newer version has replaced. */
export function ReplacedBadge({ className }: { className?: string }) {
  return (
    <span title="Replaced by a newer version" className={cn("shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] font-normal text-muted-foreground", className)}>
      Replaced
    </span>
  );
}
