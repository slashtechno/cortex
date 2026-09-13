import { useEffect, useState } from "react";
import { api } from "../lib/api.ts";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select.tsx";
import { Input } from "./ui/input.tsx";

export interface ModelOption {
  id: string;
  vision: boolean | null;
  contextLength: number | null;
  reasoning: boolean | null;
  reasoningEffortOptions: string[];
}

// Shared across every provider/model picker in the app (Settings' default model + classifier,
// an open chat's own ChatControls, a scheduled job's pinned-model override) — previously each
// re-implemented its own providers fetch, so a provider added in Settings could show up in one
// picker and not another until each copy was separately kept in sync.
export function useProviders() {
  const [providers, setProviders] = useState<{ id: string; label?: string }[]>([]);
  useEffect(() => {
    api.providers.$get().then(async (r) => setProviders((await r.json()).providers));
  }, []);
  return providers;
}

// Empty means this provider doesn't expose /v1/models; caller falls back to free-text entry
// (ProviderModelPicker below does this automatically).
export function useModelsForProvider(provider: string | null) {
  const [models, setModels] = useState<ModelOption[]>([]);
  useEffect(() => {
    setModels([]);
    if (!provider) return;
    api.providers[":id"].models.$get({ param: { id: provider } }).then(async (r) => {
      if (r.ok) setModels((await r.json()).models);
    });
  }, [provider]);
  return models;
}

export function ProviderModelPicker({
  providers,
  models,
  provider,
  model,
  disabled,
  onChangeProvider,
  onChangeModel,
}: {
  providers: { id: string; label?: string }[];
  models: ModelOption[];
  provider: string | null;
  model: string | null;
  disabled?: boolean;
  onChangeProvider: (id: string) => void;
  onChangeModel: (id: string) => void;
}) {
  const [draft, setDraft] = useState(model ?? "");
  useEffect(() => setDraft(model ?? ""), [model]);
  const currentModelOption = models.find((m) => m.id === model);

  return (
    <>
      <Select value={provider ?? ""} disabled={disabled || provider === null} onValueChange={onChangeProvider}>
        <SelectTrigger>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {providers.map((p) => (
            <SelectItem key={p.id} value={p.id}>
              {p.label || p.id}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      {models.length > 0 ? (
        <Select value={model ?? ""} disabled={disabled} onValueChange={onChangeModel}>
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {!currentModelOption && model && <SelectItem value={model}>{model}</SelectItem>}
            {models.map((m) => (
              <SelectItem key={m.id} value={m.id}>
                {m.id}
                {m.vision ? " (vision)" : ""}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : (
        <Input
          placeholder="model id"
          value={draft}
          disabled={disabled}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => draft && draft !== model && onChangeModel(draft)}
          onKeyDown={(e) => e.key === "Enter" && draft && draft !== model && onChangeModel(draft)}
        />
      )}
      {currentModelOption?.contextLength && (
        <span className="text-xs text-muted-foreground" title="Detected context window">
          {Math.round(currentModelOption.contextLength / 1000)}k ctx
        </span>
      )}
    </>
  );
}
