import { useEffect, useState } from "react";
import { Field } from "../../components/Field.tsx";
import { FormSection } from "../../components/FormSection.tsx";
import { Input } from "../../components/ui/input.tsx";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select.tsx";
import { useConfigSection } from "./useConfigSection.ts";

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

/** A `[agent]` enum setting rendered as a titled section with a select. */
export function EnumSetting<K extends string>({
  field,
  labels,
  fallback,
  title,
  description,
  placeholder,
}: {
  field: string;
  labels: Record<K, string>;
  fallback: K;
  title: string;
  description: string;
  placeholder: string;
}) {
  const { value, save, error } = useConfigSection<{ agent?: Record<string, K | undefined> }>(
    `failed to change ${title.toLowerCase()} setting`
  );
  const current = value ? (value.agent?.[field] ?? fallback) : "";
  return (
    <FormSection title={title} description={description} error={error}>
      <Select value={current} disabled={!value} onValueChange={(v) => save({ agent: { [field]: v } })}>
        <SelectTrigger className="max-w-md">
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {(Object.entries(labels) as [K, string][]).map(([key, label]) => (
            <SelectItem key={key} value={key}>
              {label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </FormSection>
  );
}
