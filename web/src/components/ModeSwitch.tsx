// Strict or Auto for one task (or a project's default): a small mono segmented control. A change applies to the next call.
import { useMutation } from "@tanstack/react-query";
import { cn } from "../lib/cn.ts";
import { Segmented, type Segment } from "./Segmented.tsx";
import type { Mode } from "@cortex/shared";
import { FormError } from "./Form.tsx";

const MODES: Segment<Mode>[] = [
  { value: "strict", label: "strict", title: "Strict: asks before every command, file change, connection write, browser step and message to another task" },
  { value: "auto", label: "auto", title: "Auto: rules, read-only commands and the reviewer decide; anything doubtful asks" },
];

export function ModeSwitch({ value, onChange, label = "Approval mode", className }: { value: Mode; onChange: (m: Mode) => Promise<unknown>; label?: string; className?: string }) {
  const change = useMutation({ mutationFn: onChange });
  const shown = change.isPending ? change.variables : value;
  return (
    <div className={cn("flex flex-col items-end", className)}>
      <Segmented label={label} value={shown} options={MODES} onChange={(m) => change.mutate(m)} />
      <FormError error={change.error} className="mt-1 text-1" />
    </div>
  );
}
