import { X } from "lucide-react";
import { cn } from "../lib/cn.ts";

export function RemovableChip({
  label,
  onRemove,
  className,
}: {
  label: string;
  onRemove: () => void;
  className?: string;
}) {
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-md border border-border bg-muted px-2 py-1 text-xs", className)}>
      {label}
      <button type="button" aria-label={`Remove ${label}`} onClick={onRemove} className="-mr-1 rounded p-1 hover:bg-background">
        <X className="size-3" />
      </button>
    </span>
  );
}
