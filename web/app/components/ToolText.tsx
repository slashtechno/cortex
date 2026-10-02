import { cn } from "../lib/cn.ts";

// A tool's name and description, shared by the Tools page and the MCP per-tool panel.
export function ToolNameCode({ name, className }: { name: string; className?: string }) {
  return <code className={cn("text-xs", className)}>{name}</code>;
}

export function ToolDescriptionText({ description, className }: { description: string; className?: string }) {
  return <p className={cn("whitespace-normal break-words text-xs text-muted-foreground", className)}>{description}</p>;
}
