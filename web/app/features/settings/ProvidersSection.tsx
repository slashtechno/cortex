import { useEffect, useState } from "react";
import { PROVIDER_KINDS, type ProviderKind } from "@cortex/shared";
import { api, extractError } from "../../lib/api.ts";
import { useVaultInfo } from "../shared/useVaultInfo.ts";
import { FormSection } from "../../components/FormSection.tsx";
import { Button } from "../../components/ui/button.tsx";
import { Input } from "../../components/ui/input.tsx";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select.tsx";
import { SecretField } from "../../components/SecretField.tsx";
import { RowAction } from "../../components/RowAction.tsx";
import { LocalOllamaButton } from "./LocalOllamaButton.tsx";
import { ModelProfiles } from "./ModelProfiles.tsx";

interface ProviderEntry {
  id: string;
  base_url: string;
  label?: string;
  api_key_secret?: string;
  kind?: ProviderKind;
  context_length?: number;
}

const PROVIDER_KIND_LABELS: Record<ProviderKind, string> = {
  "openai-compatible": "OpenAI-compatible",
  "ollama-local": "Ollama (local)",
  "ollama-cloud": "Ollama Cloud",
};

// Every provider names its own vault secret; credentials are not shared between providers.
export function ProvidersSection() {
  const [providers, setProviders] = useState<ProviderEntry[]>([]);
  const { names: vaultKeys, refresh: refreshVaultKeys } = useVaultInfo();
  const [id, setId] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [label, setLabel] = useState("");
  const [apiKeySecret, setApiKeySecret] = useState("");
  const [kind, setKind] = useState<ProviderKind>("openai-compatible");
  const [contextLength, setContextLength] = useState("");
  const [profilesFor, setProfilesFor] = useState<string | null>(null);
  const [error, setError] = useState("");

  async function refresh() {
    try {
      const res = await api.providers.$get();
      if (res.ok) setProviders((await res.json()).providers);
      else setError(await extractError(res, "failed to load providers"));
    } catch {
      setError("failed to load providers — check your connection");
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  async function save() {
    if (!id.trim()) return setError("id required");
    if (!baseUrl.trim()) return setError("Base URL required");
    const window = contextLength.trim() ? Number(contextLength) : undefined;
    if (window !== undefined && (!Number.isInteger(window) || window <= 0)) {
      return setError("Context window must be a whole number of tokens");
    }
    setError("");
    try {
      const res = await api.providers[":id"].$put({
        param: { id: id.trim() },
        json: {
          base_url: baseUrl.trim(),
          label: label.trim() || undefined,
          api_key_secret: apiKeySecret.trim() || undefined,
          kind,
          context_length: window,
        },
      });
      if (!res.ok) return setError(await extractError(res, "failed to save provider"));
      setId("");
      setBaseUrl("");
      setLabel("");
      setApiKeySecret("");
      setKind("openai-compatible");
      setContextLength("");
      await refresh();
    } catch {
      setError("failed to save provider — check your connection");
    }
  }

  function edit(p: ProviderEntry) {
    setId(p.id);
    setBaseUrl(p.base_url);
    setLabel(p.label ?? "");
    setApiKeySecret(p.api_key_secret ?? "");
    setKind(p.kind ?? "openai-compatible");
    setContextLength(p.context_length ? String(p.context_length) : "");
  }

  // Fails for a provider that exists only in the shipped config.toml: there is no override to remove.
  async function remove(providerId: string) {
    setError("");
    try {
      const res = await api.providers[":id"].$delete({ param: { id: providerId } });
      if (res.ok) await refresh();
      else setError(await extractError(res, "failed to delete provider"));
    } catch {
      setError("failed to delete provider — check your connection");
    }
  }

  return (
    <FormSection
      title="Providers"
      description="Every model endpoint the agent can use. A provider can name its own Vault secret, settable inline below."
      error={error}
    >
      <ul className="mb-3 flex flex-col gap-1.5 text-sm">
        {providers.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 py-0.5">
            <span className="min-w-0 break-words">
              <span className="font-medium">{p.label || p.id}</span>{" "}
              <code className="text-xs text-muted-foreground">{p.id}</code>{" "}
              <span className="text-xs text-muted-foreground">
                — {p.base_url} ({PROVIDER_KIND_LABELS[p.kind ?? "openai-compatible"]}
                {p.context_length ? `, ${p.context_length.toLocaleString()} tokens` : ""})
              </span>
            </span>
            {p.api_key_secret && (
              <SecretField name={p.api_key_secret} set={vaultKeys.includes(p.api_key_secret)} onSaved={refreshVaultKeys} />
            )}
            <RowAction onClick={() => setProfilesFor(profilesFor === p.id ? null : p.id)}>
              {profilesFor === p.id ? "hide profiles" : "profiles"}
            </RowAction>
            <RowAction onClick={() => edit(p)}>edit</RowAction>
            <RowAction
              tone="destructive"
              onClick={() => remove(p.id)}
              title="Only works for providers added in Settings, not the shipped default"
            >
              delete
            </RowAction>
            {profilesFor === p.id && <ModelProfiles providerId={p.id} />}
          </li>
        ))}
      </ul>

      {!providers.some((p) => p.kind === "ollama-local") && (
        <div className="mb-3">
          <LocalOllamaButton onAdded={refresh} onError={setError} />
        </div>
      )}

      <div className="grid max-w-xl grid-cols-1 gap-2 sm:grid-cols-2">
        <Input placeholder="id, required (e.g. openrouter)" value={id} onChange={(e) => setId(e.target.value)} />
        <Input placeholder="Label, optional (e.g. OpenRouter)" value={label} onChange={(e) => setLabel(e.target.value)} />
        <Input
          placeholder="Base URL, required (e.g. https://openrouter.ai/api/v1)"
          value={baseUrl}
          onChange={(e) => setBaseUrl(e.target.value)}
          className="sm:col-span-2"
        />
        <Input
          placeholder="Vault secret name, optional"
          value={apiKeySecret}
          onChange={(e) => setApiKeySecret(e.target.value)}
          className="sm:col-span-2"
        />
        <p className="-mb-1 text-xs text-muted-foreground sm:col-span-2">
          Name the secret that holds the API key (e.g. OPENROUTER_API_KEY). Leave it empty for a server that needs no key.
        </p>
        <Input
          placeholder="Context window in tokens, optional"
          inputMode="numeric"
          value={contextLength}
          onChange={(e) => setContextLength(e.target.value)}
          className="sm:col-span-2"
        />
        <p className="text-xs text-muted-foreground sm:col-span-2">
          Sets the history budget for this provider's models.
        </p>
        <Select value={kind} onValueChange={(v) => setKind(v as ProviderKind)}>
          <SelectTrigger className="sm:col-span-2">
            <SelectValue placeholder="Protocol" />
          </SelectTrigger>
          <SelectContent>
            {PROVIDER_KINDS.map((value) => (
              <SelectItem key={value} value={value}>
                {PROVIDER_KIND_LABELS[value]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="sm:col-span-2">
          <Button size="sm" onClick={save}>
            {providers.some((p) => p.id === id.trim()) ? "Update provider" : "Add provider"}
          </Button>
        </div>
      </div>
    </FormSection>
  );
}
