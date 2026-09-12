import { cn } from "../lib/cn.ts";
import { Badge } from "./ui/badge.tsx";

const VARIANT_BY_STATUS: Record<string, "default" | "success" | "warning" | "danger" | "accent"> = {
  IDLE: "default",
  RUNNING: "accent",
  WAITING_FOR_CONFIRMATION: "warning",
  PAUSED: "warning",
  FINISHED: "success",
  ERROR: "danger",
};

const DOT_COLOR_BY_VARIANT: Record<string, string> = {
  default: "bg-muted-foreground/50",
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-danger",
  accent: "bg-accent-foreground",
};

// Single source of truth for status → color, used everywhere a session
// status is shown (chat header, settings) so they can never drift apart.
export function StatusBadge({ status }: { status: string }) {
  return <Badge variant={VARIANT_BY_STATUS[status] ?? "default"}>{status}</Badge>;
}

// A full text pill reads fine in a header with room to spare, but in a narrow list row it
// regularly outweighs the title it's meant to annotate (WAITING_FOR_CONFIRMATION is 24
// characters) and, worse, competes with hover-revealed row actions for the same space. A small
// fixed-size dot carries the same color signal without taking space away from the title — the
// full word is still one hover away via the native title tooltip.
export function StatusDot({ status, className }: { status: string; className?: string }) {
  const variant = VARIANT_BY_STATUS[status] ?? "default";
  return (
    <span
      title={status}
      className={cn("inline-block size-2 shrink-0 rounded-full", DOT_COLOR_BY_VARIANT[variant], className)}
    />
  );
}
