import type { ReactNode } from "react";
import { CircleCheck, Info, OctagonX, TriangleAlert, X } from "lucide-react";
import { cn } from "../lib/cn.ts";

export type Tone = "info" | "success" | "warn" | "error";

const LOOKS = {
  info: { icon: Info, color: "text-primary" },
  success: { icon: CircleCheck, color: "text-success" },
  warn: { icon: TriangleAlert, color: "text-warning" },
  error: { icon: OctagonX, color: "text-destructive" },
} as const;

/** For messages that must stay on screen: errors, warnings, results and approvals. */
export function Callout({
  tone = "info",
  title,
  children,
  actions,
  onDismiss,
  className,
}: {
  tone?: Tone;
  title?: string;
  children?: ReactNode;
  actions?: ReactNode;
  onDismiss?: () => void;
  className?: string;
}) {
  const { icon: Icon, color } = LOOKS[tone];
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={cn("animate-appear relative grid gap-2 rounded-lg border bg-card p-3 text-sm text-card-foreground", onDismiss && "pr-9", className)}
    >
      <div className="flex min-w-0 gap-2.5">
        <Icon className={cn("mt-0.5 size-4 shrink-0", color)} />
        <div className="grid min-w-0 flex-1 gap-1">
          {title && <p className="font-medium">{title}</p>}
          {children && <div className="min-w-0 text-foreground/90">{children}</div>}
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 pl-6.5">{actions}</div>}
      {onDismiss && (
        <button
          type="button"
          aria-label="Dismiss"
          onClick={onDismiss}
          className="focus-ring absolute top-1.5 right-1.5 rounded p-1 text-muted-foreground hover:bg-muted"
        >
          <X className="size-3.5" />
        </button>
      )}
    </div>
  );
}
