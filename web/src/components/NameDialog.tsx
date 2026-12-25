// One name in a dialog: renaming a task, a file or a passkey, or naming a new folder; a failure keeps the text with the reason under it.
import { useState, type FormEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { Dialog, Field, FormActions, TextInput } from "./Form.tsx";

/** Rendered only while open, so each opening starts from `initial`. `errorOf` words a failure for this kind of name, such as a clash. */
export function NameDialog(o: {
  onOpenChange: (open: boolean) => void;
  title: string;
  label: string;
  initial?: string;
  action: string;
  maxLength: number;
  onSave: (name: string) => Promise<void>;
  errorOf?: (e: unknown, name: string) => unknown;
}) {
  const [name, setName] = useState(o.initial ?? "");
  const clean = name.trim();
  const save = useMutation({ mutationFn: o.onSave, onSuccess: () => o.onOpenChange(false) });
  const error = save.error && (o.errorOf ? o.errorOf(save.error, save.variables ?? clean) : save.error);
  function submit(e: FormEvent) {
    e.preventDefault();
    save.mutate(clean);
  }
  return (
    <Dialog open onOpenChange={o.onOpenChange} title={o.title}>
      <form onSubmit={submit} className="grid gap-4">
        <Field label={o.label} error={error}>
          {(id, d) => (
            <TextInput id={id} aria-describedby={d} value={name} readOnly={save.isPending} onChange={(e) => (setName(e.target.value), save.reset())} maxLength={o.maxLength} invalid={!!error} />
          )}
        </Field>
        <FormActions submit={o.action} pending={save.isPending} disabled={!clean || clean === o.initial} onCancel={() => o.onOpenChange(false)} />
      </form>
    </Dialog>
  );
}
