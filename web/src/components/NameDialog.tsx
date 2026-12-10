// One name in a dialog: renaming a task, a file or a passkey, or naming a new folder; a failure keeps the text with the reason under it.
import { useState, type FormEvent } from "react";
import { useMutation } from "@tanstack/react-query";
import { Button, Dialog, Field, TextInput } from "./Form.tsx";

/** `errorOf` words a failure for this kind of name, such as a clash. */
export function NameDialog(o: {
  open: boolean;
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
    <Dialog open={o.open} onOpenChange={o.onOpenChange} title={o.title}>
      <form onSubmit={submit} className="grid gap-4">
        <Field label={o.label} error={error}>
          {(id, d) => <TextInput id={id} aria-describedby={d} autoFocus value={name} onChange={(e) => (setName(e.target.value), save.reset())} maxLength={o.maxLength} invalid={!!error} />}
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="quiet" onClick={() => o.onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" disabled={save.isPending || !clean || clean === o.initial}>
            {o.action}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
