import type { HTMLAttributes } from "react";
import { cn } from "../lib/cn.ts";

const VARIANTS = {
  // Tool args/results and approval payloads: capped height, wraps long lines.
  output: "max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-md border border-border/60 bg-background/50 p-2 font-mono text-xs",
  // File contents and commands: scrolls sideways instead of wrapping.
  source: "overflow-x-auto rounded-md bg-muted p-2 text-xs",
} as const;

export function CodeBlock({
  variant = "output",
  className,
  ...props
}: HTMLAttributes<HTMLPreElement> & { variant?: keyof typeof VARIANTS }) {
  return <pre className={cn(VARIANTS[variant], className)} {...props} />;
}
