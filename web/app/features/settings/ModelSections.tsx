import { useState } from "react";
import { FormSection } from "../../components/FormSection.tsx";
import { Checkbox } from "../../components/ui/checkbox.tsx";
import { ProviderModelPicker, useProviders, useModelsForProvider } from "../../components/ProviderModelPicker.tsx";
import { ReasoningEffortField } from "../shared/ReasoningEffortField.tsx";
import { NumberField } from "./fields.tsx";
import { useConfigSection } from "./useConfigSection.ts";

interface ModelCfg {
  provider?: string;
  name?: string;
  reasoning_effort?: string | null;
  timeout_s?: number;
}

type ModelSettingsConfig = Partial<Record<"model" | "classifier", ModelCfg>>;

// Provider + model for one top-level config key; only the config key and section copy differ.
function useProviderModelSetting(configKey: "model" | "classifier") {
  const providers = useProviders();
  const { value, save, error } = useConfigSection<ModelSettingsConfig>(
    `failed to change ${configKey === "model" ? "default model" : "classifier"}`
  );
  const current = value?.[configKey];
  const models = useModelsForProvider(current?.provider ?? null);
  return {
    providers,
    models,
    current,
    error,
    save: (next: ModelCfg) => save({ [configKey]: next }),
  };
}

export function DefaultModelSection() {
  const { providers, models, current, error, save } = useProviderModelSetting("model");
  const model = current?.name ?? null;

  return (
    <FormSection
      title="Default model"
      description="Provider and model every new session starts with: chat, scheduled, or heartbeat. An open chat's own picker only changes that one session."
      error={error}
    >
      <div className="flex max-w-md flex-col gap-2">
        <ProviderModelPicker
          providers={providers}
          models={models}
          provider={current?.provider ?? null}
          model={model}
          onChangeProvider={(id) => save({ provider: id })}
          onChangeModel={(id) => save({ name: id })}
        />
        <ReasoningEffortField
          model={models.find((m) => m.id === model)}
          value={current?.reasoning_effort || null}
          onChange={(next) => save({ reasoning_effort: next })}
          showHelp
        />
      </div>
    </FormSection>
  );
}

export function ClassifierSection() {
  const { providers, models, current, error, save } = useProviderModelSetting("classifier");
  // An empty provider or name means the default model; null until the saved config has loaded.
  const [useDefaultChoice, setUseDefaultChoice] = useState<boolean | null>(null);
  const useDefault = useDefaultChoice ?? (current ? !current.provider || !current.name : false);

  return (
    <FormSection
      title="Classifier"
      description="Provider and model for small background calls: judging whether a pending egress action needs human review, deciding whether a stopped run should continue, and titling each new chat. Independent of the default model, so it can be smaller and cheaper."
      error={error}
    >
      <div className="flex max-w-md flex-col gap-2">
        <label className="flex items-center gap-2 text-sm">
          <Checkbox
            checked={useDefault}
            disabled={!current}
            onCheckedChange={(checked) => {
              setUseDefaultChoice(checked === true);
              if (checked === true) save({ provider: "", name: "" });
            }}
          />
          Use the default model for these calls
        </label>
        {!useDefault && (
          <ProviderModelPicker
            providers={providers}
            models={models}
            provider={current?.provider ?? null}
            model={current?.name ?? null}
            onChangeProvider={(id) => save({ provider: id })}
            onChangeModel={(id) => save({ name: id })}
          />
        )}
        <NumberField label="Timeout (seconds)" value={current?.timeout_s} min={1} onSave={(n) => save({ timeout_s: n })} />
      </div>
    </FormSection>
  );
}
