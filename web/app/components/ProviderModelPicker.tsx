import { useEffect, useState } from "react";
import { api } from "../lib/api.ts";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select.tsx";
import { onEnter } from "../lib/keys.ts";
import { Input } from "./ui/input.tsx";

export interface ModelOption {
  id: string;
  vision: boolean | null;
  contextLength: number | null;
  reasoning: boolean | null;
  reasoningEffortOptions: string[];
}

// Shared by every provider/model picker: Settings, an open chat, a job's pinned model.
export function useProviders() {
  const [providers, setProviders] = useState<{ id: string; label?: string }[]>([]);
  useEffect(() => {
    let cancelled = false;
    api.providers
      .$get()
      .then(async (r) => {
        if (r.ok && !cancelled) setProviders((await r.json()).providers);
      })
      .catch(() => {
        // Offline: the picker stays empty and the page's own requests report the error.
      });
    return () => {
      cancelled = true;
    };
  }, []);
  return providers;
}

// Empty when the provider doesn't list its models; ProviderModelPicker then offers free-text entry.
export function useModelsForProvider(provider: string | null) {
  const [models, setModels] = useState<ModelOption[]>([]);
  useEffect(() => {
    let cancelled = false;
    setModels([]);
    if (!provider) return;
    api.providers[":id"].models
      .$get({ param: { id: provider } })
      .then(async (r) => {
        if (r.ok && !cancelled) setModels((await r.json()).models);
      })
      .catch(() => {
        // Offline: fall back to free-text entry.
      });
    return () => {
      cancelled = true;
    };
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
  const commitDraft = () => draft && draft !== model && onChangeModel(draft);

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
          onBlur={commitDraft}
          onKeyDown={onEnter(commitDraft)}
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
