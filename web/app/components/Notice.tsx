import type { ReactNode } from "react";
import { cn } from "../lib/cn.ts";

const VARIANTS = {
  error: "text-destructive",
  warning: "text-warning",
  success: "text-success",
  muted: "text-muted-foreground",
} as const;

/** Inline status line under a form or action. Renders nothing when `children` is empty. */
export function Notice({
  variant = "error",
  children,
  className,
}: {
  variant?: keyof typeof VARIANTS;
  children?: ReactNode;
  className?: string;
}) {
  if (!children) return null;
  return <p className={cn("text-xs", VARIANTS[variant], className)}>{children}</p>;
}
