import { cn } from "../lib/cn.ts";

// Shared between routes/tools.tsx's read-only diagnostic table and routes/mcp.tsx's per-tool
// enable/disable panel — both render "a tool's name + its description" and had drifted apart on
// how the description wraps (mcp.tsx truncated to one line with an ellipsis; tools.tsx had no
// width constraint forcing a wrap at all). One shared component keeps that behavior identical
// wherever a tool gets listed, instead of two call sites each reinventing it slightly differently.
export function ToolNameCode({ name, className }: { name: string; className?: string }) {
  return <code className={cn("text-xs", className)}>{name}</code>;
}

export function ToolDescriptionText({ description, className }: { description: string; className?: string }) {
  return <p className={cn("whitespace-normal break-words text-xs text-muted-foreground", className)}>{description}</p>;
}
