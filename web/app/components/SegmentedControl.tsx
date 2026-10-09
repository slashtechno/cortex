import { cn } from "../lib/cn.ts";

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
  // Shown under the label, or as the tooltip when `compact`.
  hint?: string;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  label,
  compact = false,
  disabled = false,
  className,
}: {
  options: readonly SegmentOption<T>[];
  value: T;
  onChange: (value: T) => void;
  label: string;
  compact?: boolean;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cn(
        "rounded-lg border",
        compact ? "flex items-center gap-0.5 p-0.5" : "grid auto-cols-fr grid-flow-col gap-1 p-1",
        className
      )}
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          disabled={disabled}
          title={compact ? o.hint : undefined}
          onClick={() => onChange(o.value)}
          className={cn(
            "group focus-ring rounded-md text-xs transition-colors hover:bg-muted aria-checked:bg-foreground/90 aria-checked:text-background aria-checked:hover:bg-foreground/90 disabled:opacity-50",
            compact ? "px-2.5 py-1" : "flex flex-col items-center gap-0.5 px-2 py-1.5 text-center"
          )}
        >
          <span className={cn(!compact && "font-medium")}>{o.label}</span>
          {!compact && o.hint && <span className="text-muted-foreground group-aria-checked:text-background/70">{o.hint}</span>}
        </button>
      ))}
    </div>
  );
}
