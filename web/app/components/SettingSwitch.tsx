import { useId, useState, type ReactNode } from "react";
import * as SwitchPrimitive from "@radix-ui/react-switch";
import { cn } from "../lib/cn.ts";

/** `onChange` returns false (or throws) to say the save failed; the switch then shows the old value again. */
export function SettingSwitch({
  checked,
  onChange,
  label,
  hint,
  compact = false,
  disabled = false,
}: {
  checked: boolean;
  onChange: (checked: boolean) => Promise<boolean | void> | boolean | void;
  label: ReactNode;
  hint?: string;
  compact?: boolean;
  disabled?: boolean;
}) {
  const id = useId();
  const [busy, setBusy] = useState(false);
  // Shown while a save is in flight, so the switch moves at once.
  const [optimistic, setOptimistic] = useState<boolean | null>(null);
  const shown = optimistic ?? checked;

  async function changed(next: boolean) {
    setBusy(true);
    setOptimistic(next);
    try {
      await onChange(next);
    } catch {
      // The parent keeps the old value, which shows again below.
    } finally {
      setOptimistic(null);
      setBusy(false);
    }
  }

  return (
    <div className={cn("flex justify-between", compact ? "items-center gap-2" : "items-start gap-4")}>
      <label htmlFor={id} className={cn("grid min-w-0 cursor-pointer gap-0.5 text-sm", compact ? "font-normal" : "font-medium")}>
        {label}
        {hint && <span className="text-xs font-normal text-muted-foreground">{hint}</span>}
      </label>
      <SwitchPrimitive.Root
        id={id}
        checked={shown}
        disabled={busy || disabled}
        onCheckedChange={changed}
        className={cn(
          "focus-ring relative inline-flex shrink-0 items-center rounded-full border border-transparent transition-colors disabled:opacity-60 data-[state=checked]:bg-primary data-[state=unchecked]:bg-input",
          compact ? "h-4 w-7" : "mt-0.5 h-5 w-9"
        )}
      >
        <SwitchPrimitive.Thumb
          className={cn(
            "block rounded-full bg-background shadow transition-transform data-[state=unchecked]:translate-x-0.5",
            compact ? "size-3 data-[state=checked]:translate-x-3.5" : "size-4 data-[state=checked]:translate-x-[18px]"
          )}
        />
      </SwitchPrimitive.Root>
    </div>
  );
}
