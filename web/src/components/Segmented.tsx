// A small mono segmented control: a radio group styled as buttons, for two or three choices.
import { cn } from "../lib/cn.ts";

export type Segment<T extends string> = { value: T; label: string; title?: string };

export function Segmented<T extends string>({ value, options, onChange, label, className }: { value: T; options: Segment<T>[]; onChange: (v: T) => void; label: string; className?: string }) {
  return (
    <div role="radiogroup" aria-label={label} className={cn("flex rounded-1 border border-rule bg-paper-sunk p-0.5 font-mono text-1", className)}>
      {options.map((o) => (
        // biome-ignore lint/a11y/useSemanticElements: a segmented control; native radios cannot take the button styling
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          title={o.title}
          onClick={() => o.value !== value && onChange(o.value)}
          // The text field it filters keeps focus.
          onMouseDown={(e) => e.preventDefault()}
          className={cn(
            "h-6 min-w-0 truncate rounded-[2px] px-2 transition-colors duration-[var(--dur-instant)]",
            value === o.value ? "bg-raised text-ink shadow-[0_0_0_1px_var(--rule)]" : "text-ink-3 hover:text-ink-2",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
