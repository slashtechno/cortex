// A small mono segmented control: Base UI's radio group styled as buttons, for two or three choices.
import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { cn } from "../lib/cn.ts";

export type Segment<T extends string> = { value: T; label: string; title?: string };

export function Segmented<T extends string>({ value, options, onChange, label, className }: { value: T; options: Segment<T>[]; onChange: (v: T) => void; label: string; className?: string }) {
  return (
    <RadioGroup value={value} onValueChange={(v) => v !== value && onChange(v as T)} aria-label={label} className={cn("flex rounded-1 border border-rule bg-paper-sunk p-0.5 text-2", className)}>
      {options.map((o) => (
        <Radio.Root
          key={o.value}
          value={o.value}
          title={o.title}
          // The text field it filters keeps focus.
          onMouseDown={(e) => e.preventDefault()}
          className="hit inline-flex h-6 min-w-0 cursor-default items-center truncate rounded-[2px] px-2 text-ink-3 transition-colors duration-[var(--dur-instant)] hover:text-ink-2 data-[checked]:bg-raised data-[checked]:text-ink data-[checked]:shadow-[0_0_0_1px_var(--rule)]"
        >
          {o.label}
        </Radio.Root>
      ))}
    </RadioGroup>
  );
}
