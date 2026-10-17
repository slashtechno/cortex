import { useCallback, useEffect, useState } from "react";
import { isOllamaKind, type ApprovalMode, type ReviewSettings } from "@cortex/shared";
import { api, extractError } from "../../lib/api.ts";
import { FormSection } from "../../components/FormSection.tsx";
import { ApprovalModeControl, MODE_HINT } from "../shared/ApprovalModeControl.tsx";
import { ProviderModelPicker, useModelsForProvider, useProviders } from "../../components/ProviderModelPicker.tsx";
import { TextField } from "./fields.tsx";

/** The approval mode new chats start with, and the model auto mode asks. */
export function ApprovalSection() {
  const [settings, setSettings] = useState<ReviewSettings | null>(null);
  const [error, setError] = useState("");
  const ollamaProviders = useProviders().filter((p) => isOllamaKind(p.kind));
  const models = useModelsForProvider(settings?.provider ?? null);

  useEffect(() => {
    api.settings.review
      .$get()
      .then(async (r) => {
        if (r.ok) setSettings((await r.json()) as ReviewSettings);
        else setError(await extractError(r, "failed to load approval settings"));
      })
      .catch(() => setError("failed to load approval settings — check your connection"));
  }, []);

  const save = useCallback(async (patch: Partial<ReviewSettings>) => {
    setError("");
    try {
      const res = await api.settings.review.$patch({ json: patch });
      if (!res.ok) return setError(await extractError(res, "failed to save approval settings"));
      setSettings((await res.json()) as ReviewSettings);
    } catch {
      setError("failed to save approval settings — check your connection");
    }
  }, []);

  return (
    <FormSection
      title="Approvals"
      description="Strict asks before every shell command and every change made through a connection. Auto asks a small decision model on Ollama, which lets routine calls run and asks about the rest. Auto is not a security boundary."
      error={error}
    >
      <div className="grid max-w-xl gap-4">
        <div className="grid gap-1.5">
          <span className="text-xs font-medium">Mode for new chats</span>
          <div>
            <ApprovalModeControl
              label="Mode for new chats"
              value={settings?.defaultMode ?? "strict"}
              disabled={!settings}
              onChange={(defaultMode: ApprovalMode) => save({ defaultMode })}
            />
          </div>
          <span className="text-xs text-muted-foreground">{MODE_HINT[settings?.defaultMode ?? "strict"]} A chat can change its own mode at any time.</span>
        </div>
        <div className="grid gap-1.5">
          <span className="text-xs font-medium">Decision model</span>
          <div className="flex flex-wrap items-center gap-2">
            <ProviderModelPicker
              providers={ollamaProviders}
              models={models}
              provider={settings?.provider ?? null}
              model={settings?.model ?? null}
              disabled={!settings}
              onChangeProvider={(provider) => save({ provider })}
              onChangeModel={(model) => save({ model })}
            />
          </div>
        </div>
        {settings && !settings.provider && (
          <TextField
            label="Ollama server"
            value={settings.url}
            placeholder="http://localhost:11434"
            className="w-72 max-w-full"
            onSave={(url) => url.trim() && save({ url: url.trim() })}
          />
        )}
        <p className="text-xs text-muted-foreground">
          Pick an Ollama provider from Providers above, local or Ollama Cloud. A local server needs the model pulled (<code>ollama pull tev1</code>); Ollama Cloud runs <code>clef:cloud</code>. A chat model won't work. If the model can't be reached, a call asks.
        </p>
      </div>
    </FormSection>
  );
}
