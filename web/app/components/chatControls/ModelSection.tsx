import { useEffect, useState } from "react";
import { onEnter } from "../../lib/keys.ts";
import { Field } from "../Field.tsx";
import { SectionLabel } from "../SectionLabel.tsx";
import { ProviderModelPicker, type ModelOption } from "../ProviderModelPicker.tsx";
import { Input } from "../ui/input.tsx";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select.tsx";

const UNSET = "__unset";

export function ModelSection({
  providers,
  models,
  provider,
  model,
  reasoningEffort,
  editable,
  onChangeProvider,
  onChangeModel,
  onChangeEffort,
}: {
  providers: { id: string; label?: string }[];
  models: ModelOption[];
  provider: string;
  model: string;
  reasoningEffort: string | null;
  editable: boolean;
  onChangeProvider: (next: string) => void;
  onChangeModel: (next: string) => void;
  onChangeEffort: (next: string | null) => void;
}) {
  const [effortDraft, setEffortDraft] = useState(reasoningEffort ?? "");
  useEffect(() => setEffortDraft(reasoningEffort ?? ""), [reasoningEffort]);

  const current = models.find((m) => m.id === model);
  const commitEffort = () => effortDraft !== (reasoningEffort ?? "") && onChangeEffort(effortDraft.trim() || null);

  return (
    <section className="flex flex-col gap-2">
      <SectionLabel>Model</SectionLabel>
      <ProviderModelPicker
        providers={providers}
        models={models}
        provider={provider}
        model={model}
        disabled={!editable}
        onChangeProvider={onChangeProvider}
        onChangeModel={onChangeModel}
      />

      {current?.reasoning !== false &&
        (current && current.reasoningEffortOptions.length > 0 ? (
          <Select
            value={reasoningEffort ?? UNSET}
            disabled={!editable}
            onValueChange={(next) => onChangeEffort(next === UNSET ? null : next)}
          >
            <SelectTrigger className="text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={UNSET}>Reasoning effort: unset</SelectItem>
              {current.reasoningEffortOptions.map((o) => (
                <SelectItem key={o} value={o}>
                  Reasoning effort: {o}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <Field
            label="Reasoning effort"
            hideLabel
            hint="Not in models.dev's catalog — valid values, if any, aren't known here. Clear to fall back to the model's default."
          >
            <Input
              value={effortDraft}
              disabled={!editable}
              onChange={(e) => setEffortDraft(e.target.value)}
              onBlur={commitEffort}
              onKeyDown={onEnter(commitEffort)}
              placeholder="reasoning effort (e.g. low/medium/high) — blank to unset"
              className="h-8 text-xs md:text-xs"
            />
          </Field>
        ))}
    </section>
  );
}
