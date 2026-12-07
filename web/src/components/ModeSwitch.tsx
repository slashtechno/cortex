// Strict or Auto for one task (or a project's default): a small mono segmented control. A change applies to the next call.
import { useState } from "react";
import { cn } from "../lib/cn.ts";
import type { Mode } from "@cortex/shared";

const MODES: { value: Mode; label: string; title: string }[] = [
  { value: "strict", label: "strict", title: "Strict: asks before every command, file change and connection write" },
  { value: "auto", label: "auto", title: "Auto: rules, read-only commands and the reviewer decide; anything doubtful asks" },
];

export function ModeSwitch({ value, onChange, label = "Approval mode", className }: { value: Mode; onChange: (m: Mode) => Promise<unknown>; label?: string; className?: string }) {
  const [pending, setPending] = useState<Mode | null>(null);
  const [error, setError] = useState<string | null>(null);
  const shown = pending ?? value;
  return (
    <div className={cn("flex flex-col items-end", className)}>
      <div role="radiogroup" aria-label={label} className="flex rounded-1 border border-rule bg-paper-sunk p-0.5 font-mono text-1">
        {MODES.map((m) => (
          // biome-ignore lint/a11y/useSemanticElements: a segmented control; native radios cannot take the button styling
          <button
            key={m.value}
            type="button"
            role="radio"
            aria-checked={shown === m.value}
            title={m.title}
            onClick={async () => {
              if (m.value === shown) return;
              setPending(m.value);
              setError(null);
              try {
                await onChange(m.value);
              } catch (e) {
                setError(e instanceof Error ? e.message : String(e));
              } finally {
                setPending(null);
              }
            }}
            className={cn(
              "h-6 rounded-[2px] px-2 transition-colors duration-[var(--dur-instant)]",
              shown === m.value ? "bg-raised text-ink shadow-[0_0_0_1px_var(--rule)]" : "text-ink-3 hover:text-ink-2",
            )}
          >
            {m.label}
          </button>
        ))}
      </div>
      {error && (
        <p role="alert" className="mt-1 text-1 text-fail">
          {error}
        </p>
      )}
    </div>
  );
}
