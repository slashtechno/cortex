// A name typed in place: Enter saves, Escape cancels, and a failure keeps the text with the reason beside it.
import { useMutation } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { FormError } from "./Form.tsx";

// Task and project names, at most this long.
export const NAME_CHARS = 60;

export function InlineName(o: { initial?: string; label: string; placeholder?: string; onSave: (name: string) => Promise<void>; onDone: () => void }) {
  const [value, setValue] = useState(o.initial ?? "");
  // A ref, not `isPending`: disabling the focused input blurs it before state updates, which would save twice.
  const saving = useRef(false);
  const rename = useMutation({
    mutationFn: o.onSave,
    onSuccess: o.onDone,
    onSettled: () => void (saving.current = false),
  });
  function save() {
    if (saving.current) return;
    const name = value.trim();
    if (!name || name === o.initial) return o.onDone();
    saving.current = true;
    rename.mutate(name);
  }
  return (
    <form
      className="px-1 py-1"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <input
        aria-label={o.label}
        autoFocus
        value={value}
        disabled={rename.isPending}
        placeholder={o.placeholder}
        maxLength={NAME_CHARS}
        onChange={(e) => (setValue(e.target.value), rename.reset())}
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          e.preventDefault();
          o.onDone();
        }}
        onBlur={() => !rename.error && save()}
        className="h-8 w-full rounded-1 border border-rule-strong bg-raised px-2 text-3 text-ink outline-none focus:border-ink"
      />
      <FormError error={rename.error} className="mt-1 px-1" />
    </form>
  );
}
