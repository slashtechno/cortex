import { useEffect, useState } from "react";
import { Field } from "../../components/Field.tsx";
import { Input } from "../../components/ui/input.tsx";

/** Number input that saves on blur when the value changed and is at least `min`; otherwise it reverts. */
export function NumberField({
  label,
  value,
  min,
  onSave,
}: {
  label: string;
  value: number | undefined;
  min?: number;
  onSave: (n: number) => void;
}) {
  const [draft, setDraft] = useState<number | "">(value ?? "");
  useEffect(() => setDraft(value ?? ""), [value]);
  function commit() {
    if (draft === "" || draft < (min ?? -Infinity)) return setDraft(value ?? "");
    if (draft !== value) onSave(draft);
  }
  return (
    <Field label={label}>
      <Input
        type="number"
        className="max-w-40"
        value={draft}
        min={min}
        onChange={(e) => setDraft(e.target.value ? Number(e.target.value) : "")}
        onBlur={commit}
      />
    </Field>
  );
}

/** Text input that saves on blur, only when the value changed. */
export function TextField({
  label,
  value,
  placeholder,
  className = "max-w-56",
  onSave,
}: {
  label: string;
  value: string | undefined;
  placeholder?: string;
  className?: string;
  onSave: (v: string) => void;
}) {
  const [draft, setDraft] = useState(value ?? "");
  useEffect(() => setDraft(value ?? ""), [value]);
  return (
    <Field label={label}>
      <Input
        className={className}
        value={draft}
        placeholder={placeholder}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => draft !== (value ?? "") && onSave(draft)}
      />
    </Field>
  );
}
