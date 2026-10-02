import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { api, extractError } from "../lib/api.ts";
import { PageShell, PageTitle } from "../components/PageShell.tsx";
import { FormSection } from "../components/FormSection.tsx";
import { Button } from "../components/ui/button.tsx";
import { Input } from "../components/ui/input.tsx";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../components/ui/select.tsx";
import { Separator } from "../components/ui/separator.tsx";
import { SecretField } from "../components/SecretField.tsx";
import { WarningBanner } from "../components/WarningBanner.tsx";
import { ProviderModelPicker, useProviders, useModelsForProvider } from "../components/ProviderModelPicker.tsx";
import { X } from "lucide-react";

export default function Settings() {
  return (
    <PageShell>
      <PageTitle>Settings</PageTitle>

      <div className="flex flex-col gap-6">
        <ProvidersSection />
        <Separator />
        <DefaultModelSection />
        <Separator />
        <ClassifierSection />
        <Separator />
        <CompactionSection />
        <AutoContinueSection />
        <Separator />
        <RuntimeSection />
        <Separator />
        <IdentitySection />
        <Separator />
        <MemorySection />
        <Separator />
        <SystemPromptSection />
        <Separator />
        <SandboxSection />
        <Separator />
        <PasswordSection />
        <Separator />
        <TotpSection />
      </div>
    </PageShell>
  );
}

type ProviderKind = "openai-compatible" | "ollama-native";

interface ProviderEntry {
  id: string;
  base_url: string;
  label?: string;
  api_key_secret?: string;
  kind?: ProviderKind;
}

const PROVIDER_KIND_LABELS: Record<ProviderKind, string> = {
  "openai-compatible": "OpenAI-compatible",
  "ollama-native": "Ollama",
};

// Every endpoint the agent can call, config.toml-backed — most are OpenAI-compatible, Ollama's
// native protocol is also supported (kind). Each provider names its own vault secret —
// credentials aren't shared.
function ProvidersSection() {
  const [providers, setProviders] = useState<ProviderEntry[]>([]);
  const [vaultKeys, setVaultKeys] = useState<string[]>([]);
  const [id, setId] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [label, setLabel] = useState("");
  const [apiKeySecret, setApiKeySecret] = useState("");
  const [kind, setKind] = useState<ProviderKind>("openai-compatible");
  const [error, setError] = useState("");

  async function refresh() {
    const res = await api.providers.$get();
    setProviders((await res.json()).providers);
  }

  async function refreshVaultKeys() {
    const res = await api.vault.$get();
    setVaultKeys((await res.json()).keys);
  }

  useEffect(() => {
    refresh();
    refreshVaultKeys();
  }, []);

  async function save() {
    if (!id.trim()) return setError("id required");
    if (!baseUrl.trim()) return setError("Base URL required");
    if (!apiKeySecret.trim()) return setError("Vault secret name required");
    setError("");
    const res = await api.providers[":id"].$put({
      param: { id: id.trim() },
      json: {
        base_url: baseUrl.trim(),
        label: label.trim() || undefined,
        api_key_secret: apiKeySecret.trim(),
        kind,
      },
    });
    if (res.ok) {
      setId("");
      setBaseUrl("");
      setLabel("");
      setApiKeySecret("");
      setKind("openai-compatible");
      await refresh();
    } else {
      setError(await extractError(res, "failed to save provider"));
    }
  }

  function edit(p: ProviderEntry) {
    setId(p.id);
    setBaseUrl(p.base_url);
    setLabel(p.label ?? "");
    setApiKeySecret(p.api_key_secret ?? "");
    setKind(p.kind ?? "openai-compatible");
  }

  // 404s for a provider that only exists in the base config.toml (e.g. the
  // shipped "ollama-cloud" default) — nothing in data/config.toml to remove.
  async function remove(providerId: string) {
    setError("");
    const res = await api.providers[":id"].$delete({ param: { id: providerId } });
    if (res.ok) {
      await refresh();
    } else {
      setError(await extractError(res, "failed to delete provider"));
    }
  }

  return (
    <FormSection
      title="Providers"
      description="Every model endpoint the agent can use. Each provider names its own Vault secret, settable inline below."
      error={error}
    >
      <ul className="mb-3 flex flex-col gap-1.5 text-sm">
        {providers.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center gap-2 py-0.5">
            <span>
              <span className="font-medium">{p.label || p.id}</span>{" "}
              <code className="text-xs text-muted-foreground">{p.id}</code>{" "}
              <span className="text-xs text-muted-foreground">
                — {p.base_url} ({PROVIDER_KIND_LABELS[p.kind ?? "openai-compatible"]})
              </span>
            </span>
            {p.api_key_secret && (
              <SecretField name={p.api_key_secret} set={vaultKeys.includes(p.api_key_secret)} onSaved={refreshVaultKeys} />
            )}
            <Button variant="link" size="auto" onClick={() => edit(p)}>
              edit
            </Button>
            <Button
              variant="link"
              size="auto"
              className="text-destructive"
              onClick={() => remove(p.id)}
              title="Only works for providers added in Settings, not the shipped default"
            >
              delete
            </Button>
          </li>
        ))}
      </ul>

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
          placeholder="Vault secret name, required (e.g. OPENROUTER_API_KEY)"
          value={apiKeySecret}
          onChange={(e) => setApiKeySecret(e.target.value)}
          className="sm:col-span-2"
        />
        <Select value={kind} onValueChange={(v) => setKind(v as ProviderKind)}>
          <SelectTrigger className="sm:col-span-2">
            <SelectValue placeholder="Protocol" />
          </SelectTrigger>
          <SelectContent>
            {(Object.entries(PROVIDER_KIND_LABELS) as [ProviderKind, string][]).map(([value, label]) => (
              <SelectItem key={value} value={value}>
                {label}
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

// Shared by DefaultModelSection and ClassifierSection — both are "pick a provider + a model for
// that provider, save via PATCH /config under a different top-level key." Only what differs
// (config key, section title/copy, extra fields like the classifier's timeout) lives in the
// section components themselves. Providers/models fetching itself lives in
// ProviderModelPicker.tsx, shared with ChatControls and the Schedule page's create/edit form.
function useProviderModelSetting(configKey: "model" | "classifier") {
  const providers = useProviders();
  const [provider, setProvider] = useState<string | null>(null);
  const [model, setModel] = useState<string | null>(null);
  const models = useModelsForProvider(provider);
  const [error, setError] = useState("");

  useEffect(() => {
    api.config.$get().then(async (r) => {
      const cfg = (await r.json()) as Record<string, { provider?: string; name?: string } | undefined>;
      setProvider(cfg[configKey]?.provider ?? null);
      setModel(cfg[configKey]?.name ?? null);
    });
  }, [configKey]);

  async function save(next: { provider?: string; name?: string; timeout_s?: number; reasoning_effort?: string | null }) {
    setError("");
    const res = await api.config.$patch({ json: { [configKey]: next } });
    if (res.ok) {
      const updated = (await res.json()) as Record<string, { provider?: string; name?: string } | undefined>;
      setProvider(updated[configKey]?.provider ?? next.provider ?? provider);
      setModel(updated[configKey]?.name ?? next.name ?? model);
    } else {
      setError(await extractError(res, `failed to change ${configKey === "model" ? "default model" : "classifier"}`));
    }
    return res.ok;
  }

  return { providers, models, provider, model, error, save };
}

// The provider/model every NEW session (chat, scheduled, heartbeat) inherits unless overridden —
// same fallback routes/chat.ts's POST /sessions and scheduler/tick.ts's runJob already read from
// config.model. A session's own picker (top of an open chat) only changes THAT session.
function DefaultModelSection() {
  const { providers, models, provider, model, error, save } = useProviderModelSetting("model");
  const [reasoningEffort, setReasoningEffort] = useState<string | null>(null);
  const [effortDraft, setEffortDraft] = useState("");

  useEffect(() => {
    api.config.$get().then(async (r) => {
      const cfg = (await r.json()) as { model?: { reasoning_effort?: string } };
      setReasoningEffort(cfg.model?.reasoning_effort ?? null);
    });
  }, []);

  useEffect(() => setEffortDraft(reasoningEffort ?? ""), [reasoningEffort]);

  const currentModelOption = models.find((m) => m.id === model);
  const commitEffortDraft = async () => {
    const next = effortDraft.trim() || null;
    if (next !== reasoningEffort && (await save({ reasoning_effort: next }))) setReasoningEffort(next);
  };

  return (
    <FormSection
      title="Default model"
      description="Provider and model every new session starts with — chat, scheduled, or heartbeat. An open chat's own picker only changes that one session."
      error={error}
    >
      <div className="flex max-w-md flex-col gap-2">
        <ProviderModelPicker
          providers={providers}
          models={models}
          provider={provider}
          model={model}
          onChangeProvider={(id) => save({ provider: id })}
          onChangeModel={(id) => save({ name: id })}
        />
        {currentModelOption?.reasoning !== false &&
          (currentModelOption && currentModelOption.reasoningEffortOptions.length > 0 ? (
            <Select
              value={reasoningEffort ?? ""}
              onValueChange={async (next) => {
                const value = next || null;
                if (await save({ reasoning_effort: value })) setReasoningEffort(value);
              }}
            >
              <SelectTrigger>
                <SelectValue placeholder="Reasoning effort: unset" />
              </SelectTrigger>
              <SelectContent>
                {currentModelOption.reasoningEffortOptions.map((o) => (
                  <SelectItem key={o} value={o}>
                    Reasoning effort: {o}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <div className="flex flex-col gap-1">
              <Input
                placeholder="reasoning effort (e.g. low/medium/high) — leave blank to unset"
                value={effortDraft}
                onChange={(e) => setEffortDraft(e.target.value)}
                onBlur={commitEffortDraft}
                onKeyDown={(e) => e.key === "Enter" && commitEffortDraft()}
              />
              <p className="text-xs text-muted-foreground">
                Capabilities for this model aren't in models.dev's catalog, so valid values (if
                any) aren't known here — check the model provider's own docs. Clear the field to
                fall back to the model's default behavior.
              </p>
            </div>
          ))}
      </div>
    </FormSection>
  );
}

// The provider/model backing every "small, cheap auxiliary call" — the tier-3 egress risk
// classifier (app/src/classifier/classify.ts) and session title generation
// (app/src/sessions/generateTitle.ts) both call through app/src/classifier/auxModel.ts, sharing
// this one config instead of each needing its own. Independent of the default model above, but
// shares the same provider list/credentials.
function ClassifierSection() {
  const { providers, models, provider, model, error, save } = useProviderModelSetting("classifier");
  const [timeoutS, setTimeoutS] = useState<number | null>(null);

  useEffect(() => {
    api.config.$get().then(async (r) => {
      const cfg = (await r.json()) as { classifier?: { timeout_s?: number } };
      setTimeoutS(cfg.classifier?.timeout_s ?? null);
    });
  }, []);

  async function saveTimeout(next: number) {
    if (await save({ timeout_s: next })) setTimeoutS(next);
  }

  return (
    <FormSection
      title="Classifier"
      description="Provider and model used for small, cheap background calls: judging whether a pending egress action needs human review, and generating a short title for each new chat. Independent of the default model above — this can be smaller/cheaper."
      error={error}
    >
      <div className="flex max-w-md flex-col gap-2">
        <ProviderModelPicker
          providers={providers}
          models={models}
          provider={provider}
          model={model}
          onChangeProvider={(id) => save({ provider: id })}
          onChangeModel={(id) => save({ name: id })}
        />
        <Input
          type="number"
          placeholder="Timeout, seconds"
          value={timeoutS ?? ""}
          onChange={(e) => setTimeoutS(e.target.value ? Number(e.target.value) : null)}
          onBlur={() => timeoutS && saveTimeout(timeoutS)}
        />
      </div>
    </FormSection>
  );
}

type AutoCompact = "never" | "automated" | "always";

const AUTO_COMPACT_LABELS: Record<AutoCompact, string> = {
  always: "Always",
  automated: "Automated runs only (scheduled, heartbeat)",
  never: "Never — always stop and ask",
};

// What happens when a run's history no longer fits the model's context window. On-demand
// compaction (the Compact action on a session page) always works regardless of this setting —
// it only governs whether a run compacts itself automatically instead of stopping.
function CompactionSection() {
  const [autoCompact, setAutoCompact] = useState<AutoCompact | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api.config.$get().then(async (r) => {
      const cfg = (await r.json()) as { agent?: { auto_compact?: AutoCompact } };
      setAutoCompact(cfg.agent?.auto_compact ?? "always");
    });
  }, []);

  async function change(next: AutoCompact) {
    setError("");
    const res = await api.config.$patch({ json: { agent: { auto_compact: next } } });
    if (res.ok) {
      const updated = (await res.json()) as { agent?: { auto_compact?: AutoCompact } };
      setAutoCompact(updated.agent?.auto_compact ?? next);
    } else {
      setError(await extractError(res, "failed to change auto-compact setting"));
    }
  }

  return (
    <FormSection
      title="Compaction"
      description="What happens when a run's history no longer fits the model's context window."
      error={error}
    >
      <Select value={autoCompact ?? ""} disabled={autoCompact === null} onValueChange={(v) => change(v as AutoCompact)}>
        <SelectTrigger className="max-w-md">
          <SelectValue placeholder="Auto-compact" />
        </SelectTrigger>
        <SelectContent>
          {(Object.entries(AUTO_COMPACT_LABELS) as [AutoCompact, string][]).map(([value, label]) => (
            <SelectItem key={value} value={value}>
              {label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </FormSection>
  );
}

type AutoContinue = "never" | "chat" | "always";

const AUTO_CONTINUE_LABELS: Record<AutoContinue, string> = {
  always: "Always",
  chat: "Chat runs only",
  never: "Never",
};

// When a turn ends with text and no tool call, a small model judges whether the reply reads as
// unfinished work and, if so, the run continues on its own — at most a couple of times in a row
// (run/continuation.ts). A judge failure counts as finished.
function AutoContinueSection() {
  const [setting, setSetting] = useState<AutoContinue | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api.config.$get().then(async (r) => {
      const cfg = (await r.json()) as { agent?: { auto_continue?: AutoContinue } };
      setSetting(cfg.agent?.auto_continue ?? "always");
    });
  }, []);

  async function change(next: AutoContinue) {
    setError("");
    const res = await api.config.$patch({ json: { agent: { auto_continue: next } } });
    if (res.ok) {
      const updated = (await res.json()) as { agent?: { auto_continue?: AutoContinue } };
      setSetting(updated.agent?.auto_continue ?? next);
    } else {
      setError(await extractError(res, "failed to change auto-continue setting"));
    }
  }

  return (
    <FormSection
      title="Auto-continue"
      description="When the model stops with a progress note instead of finishing, the classifier model checks whether the work looks unfinished and the run picks back up on its own, at most twice in a row."
      error={error}
    >
      <Select value={setting ?? ""} disabled={setting === null} onValueChange={(v) => change(v as AutoContinue)}>
        <SelectTrigger className="max-w-md">
          <SelectValue placeholder="Auto-continue" />
        </SelectTrigger>
        <SelectContent>
          {(Object.entries(AUTO_CONTINUE_LABELS) as [AutoContinue, string][]).map(([value, label]) => (
            <SelectItem key={value} value={value}>
              {label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </FormSection>
  );
}

interface RuntimeConfig {
  auth?: { session_ttl_minutes?: number };
  sessions?: { retention_days?: number };
  model?: { timeout_s?: number };
  agent?: {
    max_tool_retries?: number;
    max_model_retries?: number;
    max_truncation_retries?: number;
    loop_interval_seconds?: number;
  };
}

// Previously file-only (data/config.toml or .env). Every field here is read fresh per use (loadConfig() is called live in each request/run, not
// cached at boot) — a save here takes effect on the next login/run, no restart needed.
function RuntimeSection() {
  const [cfg, setCfg] = useState<RuntimeConfig | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api.config.$get().then(async (r) => setCfg((await r.json()) as RuntimeConfig));
  }, []);

  async function save(patch: RuntimeConfig) {
    setError("");
    const res = await api.config.$patch({ json: patch });
    if (res.ok) setCfg((await res.json()) as RuntimeConfig);
    else setError(await extractError(res, "failed to save"));
  }

  return (
    <FormSection
      title="Runtime"
      description="How long a login lasts, how long finished sessions are kept, and how long a stuck model call or tool call is allowed to run before giving up."
      error={error}
    >
      <div className="flex max-w-xl flex-wrap gap-4">
        <NumberField
          label="Session length (minutes)"
          value={cfg?.auth?.session_ttl_minutes}
          min={1}
          onSave={(n) => save({ auth: { session_ttl_minutes: n } })}
        />
        <NumberField
          label="Keep finished sessions (days, 0 = forever)"
          value={cfg?.sessions?.retention_days}
          min={0}
          onSave={(n) => save({ sessions: { retention_days: n } })}
        />
        <NumberField
          label="Model call timeout (seconds)"
          value={cfg?.model?.timeout_s}
          min={1}
          onSave={(n) => save({ model: { timeout_s: n } })}
        />
        <NumberField
          label="Tool-call retries"
          value={cfg?.agent?.max_tool_retries}
          min={0}
          onSave={(n) => save({ agent: { max_tool_retries: n } })}
        />
        <NumberField
          label="Model-call retries"
          value={cfg?.agent?.max_model_retries}
          min={0}
          onSave={(n) => save({ agent: { max_model_retries: n } })}
        />
        <NumberField
          label="Scheduler/heartbeat interval (seconds)"
          value={cfg?.agent?.loop_interval_seconds}
          min={1}
          onSave={(n) => save({ agent: { loop_interval_seconds: n } })}
        />
      </div>
    </FormSection>
  );
}

// Save-on-blur, only when the value actually changed — same idiom ClassifierSection's timeout
// input already uses, factored out since RuntimeSection needs six of these.
function NumberField({
  label,
  value,
  min,
  onSave,
}: {
  label: string;
  value: number | undefined;
  min?: number;
  onSave: (n: number) => void;
}) {
  const [draft, setDraft] = useState<number | "">(value ?? "");
  useEffect(() => setDraft(value ?? ""), [value]);
  return (
    <label className="flex flex-col gap-1 text-xs text-muted-foreground">
      {label}
      <Input
        type="number"
        className="max-w-40"
        value={draft}
        min={min}
        onChange={(e) => setDraft(e.target.value ? Number(e.target.value) : "")}
        onBlur={() => draft !== "" && draft !== value && onSave(draft)}
      />
    </label>
  );
}

interface IdentityConfig {
  identity?: { name?: string; timezone?: string };
}

// Minimal stand-in for the first-run screen (plans/2026-09-18_post_refactor.md — not built
// yet) — name/timezone shown to the model in its system prompt (run/systemPrompt.ts). Unset means
// that section of the prompt is omitted entirely, not filled with a placeholder.
function IdentitySection() {
  const [cfg, setCfg] = useState<IdentityConfig | null>(null);
  const [error, setError] = useState("");
  const detectedTimezone = (() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone;
    } catch {
      return undefined;
    }
  })();

  useEffect(() => {
    api.config.$get().then(async (r) => setCfg((await r.json()) as IdentityConfig));
  }, []);

  async function save(patch: { name?: string; timezone?: string }) {
    setError("");
    const res = await api.config.$patch({ json: { identity: patch } });
    if (res.ok) setCfg((await res.json()) as IdentityConfig);
    else setError(await extractError(res, "failed to save identity"));
  }

  return (
    <FormSection title="Identity" description="Who the agent is talking to — shown to it directly, not inferred." error={error}>
      <div className="flex max-w-xl flex-wrap gap-4">
        <TextField label="Name" value={cfg?.identity?.name} onSave={(v) => save({ name: v })} />
        <TextField
          label="Timezone"
          value={cfg?.identity?.timezone}
          placeholder={detectedTimezone}
          onSave={(v) => save({ timezone: v })}
        />
      </div>
    </FormSection>
  );
}

// Save-on-blur, only when the value actually changed — same idiom as NumberField, for a string
// field instead of a number.
function TextField({
  label,
  value,
  placeholder,
  onSave,
}: {
  label: string;
  value: string | undefined;
  placeholder?: string;
  onSave: (v: string) => void;
}) {
  const [draft, setDraft] = useState(value ?? "");
  useEffect(() => setDraft(value ?? ""), [value]);
  return (
    <label className="flex flex-col gap-1 text-xs text-muted-foreground">
      {label}
      <Input
        className="max-w-56"
        value={draft}
        placeholder={placeholder}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => draft !== (value ?? "") && onSave(draft)}
      />
    </label>
  );
}

// One markdown file (data/memory.md), shown to the model in full on every turn (run/
// systemPrompt.ts). Save-on-click, not save-on-blur — a textarea mid-edit shouldn't fire a save
// on every focus change the way the small fields above do.
function MemorySection() {
  const [content, setContent] = useState<string | null>(null);
  const [saved, setSaved] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    api.memory.$get().then(async (r) => setContent((await r.json()).content));
  }, []);

  async function save() {
    if (content === null) return;
    setError("");
    const res = await api.memory.$put({ json: { content } });
    if (res.ok) setSaved(true);
    else setError(await extractError(res, "failed to save memory"));
  }

  // Rough estimate (chars / 4), same fallback run/messages.ts's estimateTokens uses when there's
  // no provider-reported usage to show instead — not a real tokenizer, just enough to see growth.
  const tokenEstimate = Math.ceil((content?.length ?? 0) / 4);

  return (
    <FormSection
      title="Memory"
      description="A file the agent can read and update across conversations, shown to it in full every turn."
      error={error}
    >
      <textarea
        className="h-40 w-full max-w-2xl resize-y rounded-md border border-border bg-background p-2 font-mono text-sm"
        value={content ?? ""}
        onChange={(e) => {
          setContent(e.target.value);
          setSaved(false);
        }}
      />
      <div className="mt-2 flex items-center gap-3">
        <Button size="sm" onClick={save} disabled={content === null || saved}>
          Save
        </Button>
        <span className="text-xs text-muted-foreground">~{tokenEstimate} tokens</span>
      </div>
    </FormSection>
  );
}

// Read-only view of exactly what run/loop.ts sends as streamText()'s `system` — this and
// Identity/Memory above all feed it, so growth here is visible rather than creeping (the
// motivating example: a small model asked for weather "based on IP" while holding an
// unrestricted HTTP tool, because nothing ever told it what it was or what it could do).
function SystemPromptSection() {
  const [prompt, setPrompt] = useState<string | null>(null);
  const [error, setError] = useState("");

  async function refresh() {
    setError("");
    const res = await api["system-prompt"].$get();
    if (res.ok) setPrompt((await res.json()).prompt);
    else setError(await extractError(res, "failed to load the system prompt"));
  }

  useEffect(() => {
    refresh();
  }, []);

  // Same chars/4 rough estimate as MemorySection above and run/messages.ts's estimateTokens.
  const tokenEstimate = Math.ceil((prompt?.length ?? 0) / 4);

  return (
    <FormSection
      title="System prompt"
      description="What every run actually sends the model as its system message, rebuilt fresh each turn."
      error={error}
    >
      <pre className="max-w-2xl overflow-x-auto whitespace-pre-wrap rounded-md border border-border bg-muted p-3 text-xs">
        {prompt ?? "Loading…"}
      </pre>
      <div className="mt-2 flex items-center gap-3">
        <Button size="sm" variant="outline" onClick={refresh}>
          Refresh
        </Button>
        <span className="text-xs text-muted-foreground">~{tokenEstimate} tokens</span>
      </div>
    </FormSection>
  );
}

interface EgressDenial {
  host: string;
  port: number;
  kind: "connect" | "http";
  reason: string;
  ts: string;
}

// Previously hardcoded in sandbox/egressProxy.ts — the sandbox's entire network policy could
// only be changed by editing a
// .ts file and rebuilding, and a comment there falsely claimed it was already config-driven.
function SandboxSection() {
  const [hosts, setHosts] = useState<string[] | null>(null);
  const [draft, setDraft] = useState("");
  const [denials, setDenials] = useState<EgressDenial[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    api.config.$get().then(async (r) => {
      const cfg = (await r.json()) as { sandbox?: { egress_allowlist?: string[] } };
      setHosts(cfg.sandbox?.egress_allowlist ?? []);
    });
    api.sandbox["egress-denials"].$get().then(async (r) => {
      const body = (await r.json()) as { denials: EgressDenial[] };
      setDenials(body.denials);
    });
  }, []);

  async function save(next: string[]) {
    setError("");
    const res = await api.config.$patch({ json: { sandbox: { egress_allowlist: next } } });
    if (res.ok) setHosts(next);
    else setError(await extractError(res, "failed to save the egress allowlist"));
  }

  function addHost() {
    const host = draft.trim().toLowerCase();
    if (!host || hosts?.includes(host)) return;
    setDraft("");
    save([...(hosts ?? []), host]);
  }

  function removeHost(host: string) {
    save((hosts ?? []).filter((h) => h !== host));
  }

  return (
    <FormSection
      title="Sandbox"
      description="Hosts a session's sandboxed shell may reach over the network. Anything else is denied outright — a subdomain of a host below is allowed too."
      error={error}
    >
      <div className="flex max-w-xl flex-wrap gap-2">
        {hosts?.map((host) => (
          <span
            key={host}
            className="flex items-center gap-1 rounded-md border border-border bg-muted px-2 py-1 text-xs"
          >
            {host}
            <button onClick={() => removeHost(host)} className="text-muted-foreground hover:text-foreground">
              <X className="size-3.5" />
            </button>
          </span>
        ))}
      </div>
      <div className="mt-2 flex max-w-md gap-2">
        <Input
          placeholder="example.com"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && addHost()}
        />
        <Button size="sm" onClick={addHost}>
          Add
        </Button>
      </div>

      {denials.length > 0 && (
        <div className="mt-4">
          <p className="mb-1 text-xs font-medium text-muted-foreground">Recently denied</p>
          <div className="flex flex-col gap-1 text-xs text-muted-foreground">
            {denials.slice(0, 10).map((d, i) => (
              <div key={i} className="flex flex-wrap gap-2">
                <span className="font-mono">{d.host}</span>
                <span>— {d.reason}</span>
                <span className="text-muted-foreground/70">{new Date(d.ts).toLocaleString()}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </FormSection>
  );
}

function PasswordSection() {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [overrideActive, setOverrideActive] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);

  useEffect(() => {
    api.auth.status
      .$get()
      .then((res) => res.json())
      .then((data) => setOverrideActive(data.passwordOverrideActive))
      .catch(() => {});
  }, []);

  async function submit() {
    setError("");
    setSuccess(false);
    const res = await api.auth.password.$post({ json: { currentPassword, newPassword } });
    if (!res.ok) {
      setError(await extractError(res, "failed to change password"));
      return;
    }
    setCurrentPassword("");
    setNewPassword("");
    setSuccess(true);
  }

  return (
    <FormSection title="Password" error={error}>
      {overrideActive && (
        <p className="mb-2 text-xs text-warning">
          CORTEX_PASSWORD_OVERRIDE is set in your environment — it reapplies on every restart, so a change here will
          be overwritten the next time the app boots unless you remove it from .env.
        </p>
      )}
      <div className="flex max-w-sm flex-col gap-2">
        <Input
          type="password"
          placeholder="Current password"
          value={currentPassword}
          onChange={(e) => setCurrentPassword(e.target.value)}
        />
        <Input
          type="password"
          placeholder="New password (min. 8 characters)"
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
        />
        <Button size="sm" onClick={submit} disabled={!currentPassword || !newPassword} className="self-start">
          Change password
        </Button>
        {success && <p className="text-sm text-success">Password changed.</p>}
      </div>
    </FormSection>
  );
}

// The QR/secret/confirm-code flow shown while 2FA setup is in progress —
// split out of TotpSection so that component only orchestrates state.
function TotpSetupFlow({
  setup,
  code,
  onChangeCode,
  onConfirm,
}: {
  setup: { secret: string; uri: string };
  code: string;
  onChangeCode: (code: string) => void;
  onConfirm: () => void;
}) {
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);

  useEffect(() => {
    QRCode.toDataURL(setup.uri, { margin: 1, width: 200 }).then(setQrDataUrl);
  }, [setup]);

  return (
    <div className="flex flex-col gap-2">
      {qrDataUrl && (
        <img src={qrDataUrl} alt="Scan with your authenticator app" className="h-40 w-40 rounded-md border border-border" />
      )}
      <p className="text-xs text-muted-foreground">
        Scan with your authenticator app, or enter this key manually: <code className="break-all">{setup.secret}</code>
      </p>
      <Input
        placeholder="Enter 6-digit code from your authenticator app"
        value={code}
        onChange={(e) => onChangeCode(e.target.value)}
      />
      <Button size="sm" onClick={onConfirm}>
        Confirm
      </Button>
    </div>
  );
}

// Password prompt to turn 2FA back off — split out for the same reason as
// TotpSetupFlow above.
function TotpDisableForm({
  password,
  onChangePassword,
  onDisable,
}: {
  password: string;
  onChangePassword: (password: string) => void;
  onDisable: () => void;
}) {
  return (
    <div className="flex items-center gap-2">
      <Input
        type="password"
        placeholder="Password to disable"
        value={password}
        onChange={(e) => onChangePassword(e.target.value)}
      />
      <Button size="sm" variant="destructive" onClick={onDisable}>
        Disable 2FA
      </Button>
    </div>
  );
}

function TotpSection() {
  const [enabled, setEnabled] = useState(false);
  const [remaining, setRemaining] = useState(0);
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
  const [error, setError] = useState("");

  async function refresh() {
    const res = await api.auth.totp.status.$get();
    if (res.ok) {
      const data = await res.json();
      setEnabled(data.enabled);
      setRemaining(data.remainingRecoveryCodes);
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  async function startSetup() {
    setError("");
    const res = await api.auth.totp.setup.$post({ json: { password: password || undefined } });
    if (!res.ok) {
      setError(await extractError(res, "failed to start setup"));
      return;
    }
    setSetup(await res.json());
  }

  async function confirmSetup() {
    setError("");
    const res = await api.auth.totp.confirm.$post({ json: { code } });
    if (!res.ok) {
      setError("invalid code");
      return;
    }
    const data = await res.json();
    setRecoveryCodes(data.recoveryCodes);
    setSetup(null);
    setCode("");
    refresh();
  }

  async function disable() {
    setError("");
    const res = await api.auth.totp.disable.$post({ json: { password } });
    if (!res.ok) {
      setError("invalid password");
      return;
    }
    setPassword("");
    refresh();
  }

  return (
    <FormSection
      title="Two-factor authentication"
      description={enabled ? `Enabled — ${remaining} recovery code(s) left.` : "Not enabled."}
      error={error}
    >
      {recoveryCodes && (
        <WarningBanner className="mb-3">
          Save these recovery codes now — shown once:
          <div className="mt-1 grid grid-cols-2 gap-1 font-mono text-sm text-foreground">
            {recoveryCodes.map((c) => (
              <span key={c}>{c}</span>
            ))}
          </div>
        </WarningBanner>
      )}

      {!enabled && !setup && (
        <Button size="sm" onClick={startSetup}>
          Enable 2FA
        </Button>
      )}

      {setup && <TotpSetupFlow setup={setup} code={code} onChangeCode={setCode} onConfirm={confirmSetup} />}

      {enabled && <TotpDisableForm password={password} onChangePassword={setPassword} onDisable={disable} />}
    </FormSection>
  );
}
