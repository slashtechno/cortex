import type { HTMLAttributes } from "react";
import { cn } from "../lib/cn.ts";

export function SectionLabel({ className, ...props }: HTMLAttributes<HTMLHeadingElement>) {
  return <h3 className={cn("text-[10px] font-semibold uppercase tracking-wide text-muted-foreground", className)} {...props} />;
}
