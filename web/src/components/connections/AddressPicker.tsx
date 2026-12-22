// Which recipients' mail a connection may read, in any folder: address patterns as chips, added by Enter, a comma or a new line.
import { useState } from "react";
import { X } from "lucide-react";
import { badAddressPattern } from "@cortex/shared";
import { Field, IconButton, TextInput } from "../Form.tsx";

export function AddressPicker({ value, onChange, disabled }: { value: string[]; onChange: (next: string[]) => void; disabled?: boolean }) {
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
    <Field label="Addresses Cortex can read" error={error} hint="Mail to these addresses, from any folder. *@duck.com matches a whole domain.">
      {(id, d) => (
        <>
          {value.length > 0 && (
            <ul aria-label="Allowed addresses" className="flex flex-wrap gap-1.5">
              {value.map((a) => (
                <li key={a} className="inline-flex h-7 max-w-full items-center gap-1 rounded-1 border border-rule pr-0.5 pl-2 font-mono text-1 text-ink-2">
                  <span className="truncate">{a}</span>
                  <IconButton icon={X} size="xs" label={`Remove ${a}`} disabled={disabled} onClick={() => onChange(value.filter((v) => v !== a))} className="text-ink-3" />
                </li>
              ))}
            </ul>
          )}
          <TextInput
            id={id}
            aria-describedby={d}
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
            mono
            placeholder="you+cortex@gmail.com"
          />
        </>
      )}
    </Field>
  );
}
