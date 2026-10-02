import type { ReactNode } from "react";
import { cn } from "../lib/cn.ts";

/**
 * `callout` (default): warning-colored text, for notes such as a generated password shown once.
 * `card`: warning-tinted container that keeps normal text color, for blocks with their own content.
 */
export function WarningBanner({
  variant = "callout",
  children,
  className,
}: {
  variant?: "callout" | "card";
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "rounded-md border border-warning/40 bg-warning/10",
        variant === "callout" && "p-3 text-xs text-warning",
        className
      )}
    >
      {children}
    </div>
  );
}
