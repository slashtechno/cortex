import { FormSection } from "../../components/FormSection.tsx";
import { ProviderModelPicker, useProviders, useModelsForProvider } from "../../components/ProviderModelPicker.tsx";
import { ReasoningEffortField } from "../shared/ReasoningEffortField.tsx";
import { useConfigSection } from "./useConfigSection.ts";

interface ModelCfg {
  provider?: string;
  name?: string;
  reasoning_effort?: string | null;
  timeout_s?: number;
}

export function DefaultModelSection() {
  const providers = useProviders();
  const { value, save, error } = useConfigSection<{ model?: ModelCfg }>("failed to change the default model");
  const current = value?.model;
  const models = useModelsForProvider(current?.provider ?? null);
  const model = current?.name ?? null;
  const update = (next: ModelCfg) => save({ model: next });

  return (
    <FormSection
      title="Default model"
      description="The provider and model every new chat starts with, including scheduled and heartbeat runs. An open chat's own picker changes only that chat."
      error={error}
    >
      <div className="flex max-w-md flex-col gap-2">
        <ProviderModelPicker
          providers={providers}
          models={models}
          provider={current?.provider ?? null}
          model={model}
          onChangeProvider={(id) => update({ provider: id })}
          onChangeModel={(id) => update({ name: id })}
        />
        <ReasoningEffortField
          model={models.find((m) => m.id === model)}
          value={current?.reasoning_effort || null}
          onChange={(next) => update({ reasoning_effort: next })}
          showHelp
        />
      </div>
    </FormSection>
  );
}
