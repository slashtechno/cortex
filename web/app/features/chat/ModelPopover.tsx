import { Cpu } from "lucide-react";
import type { ChatDraft } from "../../lib/chatActions.ts";
import { ProviderModelPicker, useModelsForProvider, useProviders } from "../../components/ProviderModelPicker.tsx";
import { Button } from "../../components/ui/button.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../../components/ui/popover.tsx";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select.tsx";

export type ModelValue = Pick<ChatDraft, "provider" | "model" | "reasoningEffort">;

/** The chat's model and reasoning effort. */
export function ModelPopover({ value, disabled, onChange }: { value: ModelValue; disabled: boolean; onChange: (patch: Partial<ModelValue>) => void }) {
  const providers = useProviders();
  const models = useModelsForProvider(value.provider);
  const effortOptions = models.find((m) => m.id === value.model)?.reasoningEffortOptions ?? [];

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm" className="h-8 min-w-0 max-w-40 gap-1.5 px-2 text-muted-foreground" aria-label="Model">
          <Cpu className="size-3.5 shrink-0" />
          <span className="truncate text-xs">{value.model ?? "No model"}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent className="grid gap-2">
        <ProviderModelPicker
          providers={providers}
          models={models}
          provider={value.provider}
          model={value.model}
          disabled={disabled}
          onChangeProvider={(provider) => onChange({ provider })}
          onChangeModel={(model) => onChange({ model })}
        />
        {effortOptions.length > 0 && (
          <Select
            value={value.reasoningEffort ?? "default"}
            disabled={disabled}
            onValueChange={(v) => onChange({ reasoningEffort: v === "default" ? null : v })}
          >
            <SelectTrigger aria-label="Reasoning effort">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="default">Reasoning: model default</SelectItem>
              {effortOptions.map((o) => (
                <SelectItem key={o} value={o}>
                  Reasoning: {o}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        {disabled && <p className="text-xs text-muted-foreground">The model can change once the agent is not working.</p>}
      </PopoverContent>
    </Popover>
  );
}
