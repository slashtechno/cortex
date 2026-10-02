import type { ReactNode } from "react";
import { cn } from "../lib/cn.ts";
import { Notice } from "./Notice.tsx";

/** Label, control, optional hint and error. Wraps the control in its `<label>`, so no ids are needed. */
export function Field({
  label,
  hideLabel,
  hint,
  error,
  className,
  children,
}: {
  label: string;
  hideLabel?: boolean;
  hint?: ReactNode;
  error?: string | null;
  className?: string;
  children: ReactNode;
}) {
  return (
    <label className={cn("flex flex-col gap-1", className)}>
      <span className={cn("text-xs font-medium", hideLabel && "sr-only")}>{label}</span>
      {children}
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
      <Notice>{error}</Notice>
    </label>
  );
}
