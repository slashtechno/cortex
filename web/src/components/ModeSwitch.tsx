// Strict or Auto for one task (or a project's default): a small segmented control. A change applies to the next call.
import { useMutation } from "@tanstack/react-query";
import { cn } from "../lib/cn.ts";
import { Segmented, type Segment } from "./Segmented.tsx";
import type { Mode } from "@cortex/shared";
import { FormError } from "./Form.tsx";
import { useToast } from "./Toaster.tsx";

const WHAT: Record<Mode, string> = {
  strict: "Asks before every command, file change, connection write, app change, browser step and message to another task.",
  auto: "Rules, read-only commands and the reviewer decide; anything doubtful asks.",
};

export const MODES: Segment<Mode>[] = [
  { value: "strict", label: "Strict", title: `Strict: ${WHAT.strict}` },
  { value: "auto", label: "Auto", title: `Auto: ${WHAT.auto}` },
];

export function ModeSwitch({ value, onChange, className }: { value: Mode; onChange: (m: Mode) => Promise<unknown>; className?: string }) {
  const toast = useToast();
  // A tooltip never shows on touch, so a change says what the mode does.
  const change = useMutation({ mutationFn: onChange, onSuccess: (_, m) => void toast.add({ title: m === "strict" ? "Strict" : "Auto", description: WHAT[m] }) });
  const shown = change.isPending ? change.variables : value;
  return (
    <div className={cn("flex flex-col items-end", className)}>
      <Segmented label="Approval mode" value={shown} options={MODES} onChange={(m) => change.mutate(m)} />
      <FormError error={change.error} className="mt-1 text-1" />
    </div>
  );
}
