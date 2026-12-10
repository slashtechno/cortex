// Strict or Auto for one task (or a project's default): a small mono segmented control. A change applies to the next call.
import { useState } from "react";
import { cn } from "../lib/cn.ts";
import { Segmented, type Segment } from "./Segmented.tsx";
import type { Mode } from "@cortex/shared";
import { errorText } from "./Form.tsx";

const MODES: Segment<Mode>[] = [
  { value: "strict", label: "strict", title: "Strict: asks before every command, file change, connection write, browser step and message to another task" },
  { value: "auto", label: "auto", title: "Auto: rules, read-only commands and the reviewer decide; anything doubtful asks" },
];

export function ModeSwitch({ value, onChange, label = "Approval mode", className }: { value: Mode; onChange: (m: Mode) => Promise<unknown>; label?: string; className?: string }) {
  const [pending, setPending] = useState<Mode | null>(null);
  const [error, setError] = useState<string | null>(null);
  const shown = pending ?? value;
  return (
    <div className={cn("flex flex-col items-end", className)}>
      <Segmented
        label={label}
        value={shown}
        options={MODES}
        onChange={async (m) => {
          setPending(m);
          setError(null);
          try {
            await onChange(m);
          } catch (e) {
            setError(errorText(e));
          } finally {
            setPending(null);
          }
        }}
      />
      {error && (
        <p role="alert" className="mt-1 text-1 text-fail">
          {error}
        </p>
      )}
    </div>
  );
}
