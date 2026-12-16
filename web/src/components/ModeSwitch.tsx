// Strict or Auto for one task (or a project's default): a small segmented control. A change applies to the next call.
import { useMutation } from "@tanstack/react-query";
import { cn } from "../lib/cn.ts";
import { Segmented, type Segment } from "./Segmented.tsx";
import type { Mode } from "@cortex/shared";
import { FormError } from "./Form.tsx";

export const MODES: Segment<Mode>[] = [
  { value: "strict", label: "Strict", title: "Strict: asks before every command, file change, connection write, app change, browser step and message to another task" },
  { value: "auto", label: "Auto", title: "Auto: rules, read-only commands and the reviewer decide; anything doubtful asks" },
];

export function ModeSwitch({ value, onChange, className }: { value: Mode; onChange: (m: Mode) => Promise<unknown>; className?: string }) {
  const change = useMutation({ mutationFn: onChange });
  const shown = change.isPending ? change.variables : value;
  return (
    <div className={cn("flex flex-col items-end", className)}>
      <Segmented label="Approval mode" value={shown} options={MODES} onChange={(m) => change.mutate(m)} />
      <FormError error={change.error} className="mt-1 text-1" />
    </div>
  );
}
