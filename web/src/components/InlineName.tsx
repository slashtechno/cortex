// A name typed in place: Enter saves, Escape cancels, and a failure keeps the text with the reason beside it.
import { useRef, useState } from "react";
import { errorText } from "./Form.tsx";

export function InlineName(o: { initial?: string; label: string; placeholder?: string; onSave: (name: string) => Promise<void>; onDone: () => void }) {
  const [value, setValue] = useState(o.initial ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // A ref, not `busy`: disabling the focused input blurs it before state updates, which would save twice.
  const saving = useRef(false);
  async function save() {
    if (saving.current) return;
    const name = value.trim();
    if (!name || name === o.initial) return o.onDone();
    saving.current = true;
    setBusy(true);
    try {
      await o.onSave(name);
      o.onDone();
    } catch (e) {
      setError(errorText(e));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  return (
    <form
      className="px-1 py-1"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <input
        aria-label={o.label}
        autoFocus
        value={value}
        disabled={busy}
        placeholder={o.placeholder}
        maxLength={60}
        onChange={(e) => (setValue(e.target.value), setError(null))}
        onKeyDown={(e) => e.key === "Escape" && o.onDone()}
        onBlur={() => !error && void save()}
        className="h-8 w-full rounded-1 border border-rule-strong bg-raised px-2 text-3 text-ink outline-none focus:border-ink"
      />
      {error && (
        <p role="alert" className="mt-1 px-1 text-2 text-fail">
          {error}
        </p>
      )}
    </form>
  );
}
