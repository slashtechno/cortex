import { useState } from "react";
import { onEnter } from "../../lib/keys.ts";
import { Textarea } from "../ui/textarea.tsx";

/** Inline editor for a user message: Enter or "Save & resend" submits, Escape or Cancel discards. */
export function EditableDraft({ initial, onSubmit, onCancel }: { initial: string; onSubmit: (text: string) => void; onCancel: () => void }) {
  const [draft, setDraft] = useState(initial);
  const submit = () => {
    if (draft.trim()) onSubmit(draft);
    else onCancel();
  };
  return (
    <div className="flex w-full max-w-[80%] flex-col gap-1 self-end">
      <Textarea
        autoFocus
        rows={4}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") onCancel();
          else onEnter(submit)(e);
        }}
        className="max-h-[60vh] min-h-24 resize-y rounded-2xl px-4 py-2.5"
      />
      <div className="flex justify-end gap-2 text-xs text-muted-foreground">
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="font-medium text-foreground" onClick={submit}>
          Save & resend
        </button>
      </div>
    </div>
  );
}
