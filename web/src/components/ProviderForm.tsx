// Add or edit a model provider: Ollama on this machine or the network, Ollama Cloud with a key, or an OpenAI-compatible server.
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { ProviderInput, ProviderKind, ProviderModels, ProviderSummary } from "@cortex/shared";
import { api, ApiError } from "../lib/api.ts";
import { Button, Field, Select, TextInput, errorText } from "./Form.tsx";

export const KIND_LABEL: Record<ProviderKind, string> = { ollama: "Ollama", "ollama-cloud": "Ollama Cloud", "openai-compatible": "OpenAI-compatible" };
const KIND_DETAIL: Record<ProviderKind, string> = {
  ollama: "A server on this machine or the network",
  "ollama-cloud": "Hosted models with an ollama.com key",
  "openai-compatible": "OpenRouter, LM Studio, vLLM, OpenAI and others",
};

export function ProviderForm({
  initial,
  onSaved,
  onCancel,
  submitLabel,
}: {
  initial?: ProviderSummary;
  onSaved: (r: { provider: ProviderSummary; models: ProviderModels }) => void;
  onCancel?: () => void;
  submitLabel?: string;
}) {
  const [kind, setKind] = useState<ProviderKind>(initial?.kind ?? "ollama");
  const [name, setName] = useState(initial?.name ?? "");
  const setup = useQuery({ queryKey: ["setup"], queryFn: api.setup, enabled: !initial });
  // Untouched, the address follows where core looks for Ollama (the host when core runs in a container).
  const [typed, setUrl] = useState<string | null>(initial?.url ?? null);
  const url = typed ?? setup.data?.ollamaUrl ?? "";
  const [apiKey, setApiKey] = useState("");
  const [numCtx, setNumCtx] = useState(initial?.options.numCtx ? String(initial.options.numCtx) : "");
  const [keepAlive, setKeepAlive] = useState(initial?.options.keepAlive ?? "15m");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const body: ProviderInput = {
        kind,
        name: name.trim() || KIND_LABEL[kind],
        url: kind === "ollama-cloud" ? "" : url,
        ...(apiKey ? { apiKey } : {}),
        ...(kind === "ollama" ? { options: { ...(numCtx.trim() ? { numCtx: Number(numCtx) } : {}), keepAlive } } : {}),
      };
      onSaved(initial ? await api.updateProvider(initial.id, body) : await api.addProvider(body));
    } catch (e) {
      setError(e instanceof ApiError || e instanceof Error ? e.message : errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      {!initial && (
        <Field label="Kind">
          {(id) => (
            <Select
              id={id}
              value={kind}
              onChange={(v) => setKind(v as ProviderKind)}
              groups={[{ label: "", options: (Object.keys(KIND_LABEL) as ProviderKind[]).map((k) => ({ value: k, label: KIND_LABEL[k], detail: KIND_DETAIL[k] })) }]}
            />
          )}
        </Field>
      )}
      <Field label="Name">{(id, d) => <TextInput id={id} aria-describedby={d} value={name} onChange={(e) => setName(e.target.value)} placeholder={KIND_LABEL[kind]} autoComplete="off" />}</Field>
      {kind !== "ollama-cloud" && (
        <Field label="Address" hint={kind === "ollama" ? "This machine or another on your network." : "Usually ends in /v1."}>
          {(id, d) => (
            <TextInput
              id={id}
              aria-describedby={d}
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              className="font-mono text-2"
              placeholder={kind === "ollama" ? (setup.data?.ollamaUrl ?? undefined) : "https://openrouter.ai/api/v1"}
            />
          )}
        </Field>
      )}
      {kind !== "ollama" && (
        <Field
          label="API key"
          hint={initial?.hasKey ? "Saved. Enter a new one to replace it." : kind === "ollama-cloud" ? "Create one at ollama.com/settings/keys." : "Leave empty for a server without keys."}
        >
          {(id, d) => <TextInput id={id} aria-describedby={d} type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} autoComplete="off" spellCheck={false} />}
        </Field>
      )}
      {kind === "ollama" && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Context window" hint="Tokens per request. Empty uses the server's.">
            {(id, d) => <TextInput id={id} aria-describedby={d} value={numCtx} onChange={(e) => setNumCtx(e.target.value)} inputMode="numeric" className="font-mono text-2" />}
          </Field>
          <Field label="Keep loaded" hint="Such as 15m or 2h.">
            {(id, d) => <TextInput id={id} aria-describedby={d} value={keepAlive} onChange={(e) => setKeepAlive(e.target.value)} className="font-mono text-2" spellCheck={false} />}
          </Field>
        </div>
      )}
      {error && (
        <p role="alert" className="text-2 text-fail">
          {error}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        {onCancel && (
          <Button variant="quiet" onClick={onCancel}>
            Cancel
          </Button>
        )}
        <Button variant="primary" type="submit" disabled={busy}>
          {busy ? "Checking" : (submitLabel ?? (initial ? "Save" : "Add provider"))}
        </Button>
      </div>
    </form>
  );
}
