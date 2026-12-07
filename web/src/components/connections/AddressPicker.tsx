// Which recipients' mail a connection may read, in any folder: address patterns as chips, added by Enter, a comma or a new line.
import { useId, useState } from "react";
import { X } from "lucide-react";
import { badAddressPattern } from "@cortex/shared";
import { TextInput } from "../Form.tsx";

export function AddressPicker({ value, onChange, disabled }: { value: string[]; onChange: (next: string[]) => void; disabled?: boolean }) {
  const id = useId();
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);

  /** Takes every complete entry out of the text; one that is refused stays in the box with the reason. */
  function add(text: string, final: boolean) {
    const parts = text.split(/[\n,]/);
    const rest = final ? "" : (parts.pop() ?? "");
    const next = [...value];
    for (const p of parts.map((x) => x.trim().toLowerCase()).filter(Boolean)) {
      const why = badAddressPattern(p);
      if (why) {
        setError(why);
        setDraft(p);
        return onChange(next);
      }
      if (!next.includes(p)) next.push(p);
    }
    setError(null);
    setDraft(rest);
    if (next.length !== value.length) onChange(next);
  }

  return (
    <div className="grid content-start gap-1">
      <label htmlFor={id} className="text-2 font-medium text-ink">
        Addresses Cortex can read
      </label>
      <p id={`${id}-hint`} className="text-2 text-ink-3">
        Mail to these addresses, from any folder. * matches anything.
      </p>
      {value.length > 0 && (
        <ul aria-label="Allowed addresses" className="flex flex-wrap gap-1.5">
          {value.map((a) => (
            <li key={a} className="inline-flex h-7 max-w-full items-center gap-1 rounded-1 border border-rule pr-0.5 pl-2 font-mono text-1 text-ink-2">
              <span className="truncate">{a}</span>
              <button
                type="button"
                aria-label={`Remove ${a}`}
                disabled={disabled}
                onClick={() => onChange(value.filter((v) => v !== a))}
                className="press inline-flex size-6 shrink-0 items-center justify-center rounded-1 text-ink-3"
              >
                <X size={14} strokeWidth={1.75} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      <TextInput
        id={id}
        aria-describedby={`${id}-hint`}
        value={draft}
        disabled={disabled}
        invalid={!!error}
        onChange={(e) => (/[\n,]/.test(e.target.value) ? add(e.target.value, false) : (setDraft(e.target.value), setError(null)))}
        onPaste={(e) => {
          const text = e.clipboardData.getData("text");
          if (!/[\n,]/.test(text)) return;
          e.preventDefault();
          add(`${draft}${text}`, true);
        }}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || !draft.trim()) return;
          e.preventDefault();
          add(draft, true);
        }}
        onBlur={() => draft.trim() && add(draft, true)}
        className="font-mono text-2"
        spellCheck={false}
        autoComplete="off"
        placeholder="you+cortex@gmail.com"
      />
      {error && (
        <p role="alert" className="text-2 text-fail">
          {error}
        </p>
      )}
    </div>
  );
}
