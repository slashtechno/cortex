import type { ReactNode } from "react";
import { cn } from "../lib/cn.ts";

// Shared shell for a "shown once, save this now" style callout — a generated password, TOTP
// recovery codes. Previously the same `rounded-md border border-warning/40 bg-warning/10 p-3
// text-xs text-warning` div was hand-typed identically in AuthGate.tsx and settings.tsx.
export function WarningBanner({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn("rounded-md border border-warning/40 bg-warning/10 p-3 text-xs text-warning", className)}>
      {children}
    </div>
  );
}
