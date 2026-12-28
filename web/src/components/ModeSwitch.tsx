// Strict or Auto, in the composer's bar: for a task about to start, or one under way, from its next call.
import { useMutation } from "@tanstack/react-query";
import type { Mode } from "@cortex/shared";
import { Select } from "./Form.tsx";
import { useToast } from "./Toaster.tsx";

const WHAT: Record<Mode, string> = {
  strict: "Asks before every command, file change, connection write, app change, browser step, message to another task, and change to a memory or schedule you kept.",
  auto: "Rules, read-only commands and the reviewer decide; anything doubtful asks.",
};

export const MODE_WORD: Record<Mode, string> = { strict: "Strict", auto: "Auto" };

export const MODES = (["strict", "auto"] as const).map((value) => ({ value, label: MODE_WORD[value], title: WHAT[value], detail: WHAT[value] }));

export function ModeSwitch({ value, onChange }: { value: Mode; onChange: (m: Mode) => Promise<unknown> }) {
  const toast = useToast();
  const change = useMutation({ mutationFn: onChange, onError: toast.failed("Could not change the mode") });
  return (
    <Select
      label="Approval mode"
      value={change.isPending ? change.variables : value}
      disabled={change.isPending}
      onChange={(m) => change.mutate(m as Mode)}
      options={MODES}
      quiet
      className="shrink-0"
    />
  );
}
