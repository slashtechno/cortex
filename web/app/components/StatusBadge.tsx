import { cn } from "../lib/cn.ts";
import { SESSION_STATUS_VARIANT, type BadgeVariant } from "../lib/statusVariant.ts";
import { Badge } from "./ui/badge.tsx";

const DOT_COLOR_BY_VARIANT: Record<BadgeVariant, string> = {
  default: "bg-muted-foreground/50",
  success: "bg-success",
  warning: "bg-warning",
  destructive: "bg-destructive",
  accent: "bg-accent-foreground",
};

const variantOf = (status: string): BadgeVariant => SESSION_STATUS_VARIANT[status] ?? "default";

export function StatusBadge({ status }: { status: string }) {
  return <Badge variant={variantOf(status)}>{status}</Badge>;
}

// A dot carries the same color in a narrow list row, where the full word (WAITING_FOR_CONFIRMATION
// is 24 characters) would crowd out the title; the word is in the tooltip.
export function StatusDot({ status, className }: { status: string; className?: string }) {
  return (
    <span
      title={status}
      className={cn("inline-block size-2 shrink-0 rounded-full", DOT_COLOR_BY_VARIANT[variantOf(status)], className)}
    />
  );
}
