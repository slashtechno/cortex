import type { ReactNode } from "react";

export function BubbleLabel({ children }: { children: ReactNode }) {
  return <div className="flex items-center gap-1 text-[11px] font-medium uppercase tracking-wide opacity-70">{children}</div>;
}
