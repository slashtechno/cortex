import { useEffect, useState } from "react";
import { Input } from "../../components/ui/input.tsx";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select.tsx";
import type { ModelOption } from "../../components/ProviderModelPicker.tsx";
import { onEnter } from "../../lib/keys.ts";

const UNSET = "__unset";

/** Reasoning-effort picker: a Select when the model lists its options, free text otherwise. */
export function ReasoningEffortField({
  model,
  value,
  onChange,
  showHelp,
}: {
  model: ModelOption | undefined;
  value: string | null;
  onChange: (next: string | null) => void;
  showHelp?: boolean;
}) {
  const [draft, setDraft] = useState(value ?? "");
  useEffect(() => setDraft(value ?? ""), [value]);

  if (model?.reasoning === false) return null;

  if (model && model.reasoningEffortOptions.length > 0) {
    return (
      <Select value={value ?? UNSET} onValueChange={(next) => onChange(next === UNSET ? null : next)}>
        <SelectTrigger>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={UNSET}>Reasoning effort: unset</SelectItem>
          {model.reasoningEffortOptions.map((o) => (
            <SelectItem key={o} value={o}>
              Reasoning effort: {o}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    );
  }

  const commit = () => {
    const next = draft.trim() || null;
    if (next !== value) onChange(next);
  };

  return (
    <div className="flex flex-col gap-1">
      <Input
        placeholder="reasoning effort (e.g. low/medium/high) — leave blank to unset"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={onEnter(commit)}
      />
      {showHelp && (
        <p className="text-xs text-muted-foreground">
          This model isn't in the models.dev catalog, so its valid values aren't known here. Check the
          provider's docs. Clear the field to use the model's default.
        </p>
      )}
    </div>
  );
}
