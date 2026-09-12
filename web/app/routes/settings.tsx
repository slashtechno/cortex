import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import QRCode from "qrcode";
import { api, extractError } from "../lib/api.ts";
import { PageShell, PageTitle } from "../components/PageShell.tsx";
import { StatusBadge } from "../components/StatusBadge.tsx";
import { FormSection } from "../components/FormSection.tsx";
import { ModePicker } from "../components/ModePicker.tsx";
import { Button } from "../components/ui/button.tsx";
import { Input } from "../components/ui/input.tsx";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../components/ui/select.tsx";
import { Separator } from "../components/ui/separator.tsx";
import { SecretField } from "../components/SecretField.tsx";
import { WarningBanner } from "../components/WarningBanner.tsx";

export default function Settings() {
  return (
    <PageShell>
      <PageTitle>Settings</PageTitle>

      <div className="flex flex-col gap-6">
        <DefaultModeSection />
        <Separator />
        <SessionModeSection />
        <Separator />
        <ProvidersSection />
        <Separator />
        <DefaultModelSection />
        <Separator />
        <ClassifierSection />
        <Separator />
        <CompactionSection />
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
            <button className="text-left hover:underline" onClick={() => edit(p)}>
              <span className="font-medium">{p.label || p.id}</span>{" "}
              <code className="text-xs text-muted-foreground">{p.id}</code>{" "}
              <span className="text-xs text-muted-foreground">
                — {p.base_url} ({PROVIDER_KIND_LABELS[p.kind ?? "openai-compatible"]})
              </span>
            </button>
            {p.api_key_secret && (
              <SecretField name={p.api_key_secret} set={vaultKeys.includes(p.api_key_secret)} onSaved={refreshVaultKeys} />
            )}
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

interface ModelOption {
  id: string;
  vision: boolean | null;
  contextLength: number | null;
  reasoning: boolean | null;
  reasoningEffortOptions: string[];
}

// Shared by DefaultModelSection and ClassifierSection — both are "pick a provider + a model for
// that provider, save via PATCH /config under a different top-level key." Only what differs
// (config key, section title/copy, extra fields like the classifier's timeout) lives in the
// section components themselves.
function useProviderModelSetting(configKey: "model" | "classifier") {
  const [providers, setProviders] = useState<{ id: string; label?: string }[]>([]);
  const [models, setModels] = useState<ModelOption[]>([]);
  const [provider, setProvider] = useState<string | null>(null);
  const [model, setModel] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api.providers.$get().then(async (r) => setProviders((await r.json()).providers));
    api.config.$get().then(async (r) => {
      const cfg = (await r.json()) as Record<string, { provider?: string; name?: string } | undefined>;
      setProvider(cfg[configKey]?.provider ?? null);
      setModel(cfg[configKey]?.name ?? null);
    });
  }, [configKey]);

  useEffect(() => {
    if (!provider) return;
    setModels([]);
    api.providers[":id"].models.$get({ param: { id: provider } }).then(async (r) => {
      if (r.ok) setModels((await r.json()).models);
    });
  }, [provider]);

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

function ProviderModelPicker({
  providers,
  models,
  provider,
  model,
  onChangeProvider,
  onChangeModel,
}: {
  providers: { id: string; label?: string }[];
  models: ModelOption[];
  provider: string | null;
  model: string | null;
  onChangeProvider: (id: string) => void;
  onChangeModel: (id: string) => void;
}) {
  const [draft, setDraft] = useState(model ?? "");
  useEffect(() => setDraft(model ?? ""), [model]);
  const currentModelOption = models.find((m) => m.id === model);

  return (
    <>
      <Select value={provider ?? ""} disabled={provider === null} onValueChange={onChangeProvider}>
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
        <Select value={model ?? ""} onValueChange={onChangeModel}>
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

// The provider/model backing every "small, cheap auxiliary call" — the dangerous-mode risk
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
      description="Provider and model used for small, cheap background calls: judging whether a pending tool call needs human review in dangerous mode, and generating a short title for each new chat. Independent of the default model above — this can be smaller/cheaper."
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

// Applies to every NEW session (chat, scheduled, heartbeat) — independent of
// any open chat session, so it's usable from a cold /settings visit.
function DefaultModeSection() {
  const [mode, setMode] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api.config.$get().then(async (r) => setMode((await r.json()).auth?.default_mode ?? "basic"));
  }, []);

  async function changeDefault(next: string) {
    setError("");
    const res = await api.config.$patch({
      json: { default_mode: next as "basic" | "ask" | "dangerous" },
    });
    if (res.ok) {
      const updated = (await res.json()) as { auth?: { default_mode?: string } };
      setMode(updated.auth?.default_mode ?? next);
    } else {
      setError(await extractError(res, "failed to change default mode"));
    }
  }

  return (
    <FormSection title="Default mode" description="Applied to every new session — chat, scheduled, or heartbeat." error={error}>
      <ModePicker mode={mode} onChange={changeDefault} />
    </FormSection>
  );
}

// Overrides the mode for one already-running/open session — only meaningful
// with a session open, unlike the default above.
function SessionModeSection() {
  const [searchParams] = useSearchParams();
  const sessionId = searchParams.get("session");
  const [mode, setMode] = useState<string | null>(null);
  const [status, setStatus] = useState<string>("");
  const [error, setError] = useState<string>("");

  useEffect(() => {
    if (!sessionId) return;
    let cancelled = false;
    api.sessions[":id"].$get({ param: { id: sessionId } }).then(async (r) => {
      if (cancelled || !r.ok) return;
      const session = (await r.json()) as { mode: string; status: string };
      setMode(session.mode);
      setStatus(session.status);
    });
    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  async function changeMode(next: string) {
    if (!sessionId) return;
    setError("");
    const res = await api.sessions[":id"].settings.$patch({
      param: { id: sessionId },
      json: { mode: next as "basic" | "ask" | "dangerous" },
    });
    if (res.ok) {
      const updated = (await res.json()) as { mode: string; status: string };
      setMode(updated.mode);
      setStatus(updated.status);
    } else {
      setError(await extractError(res, "failed to change mode"));
    }
  }

  return (
    <FormSection title="Current session mode" error={error}>
      {!sessionId && <p className="text-sm text-muted-foreground">Open a chat session first to override its mode.</p>}
      {sessionId && (
        <>
          <ModePicker mode={mode} onChange={changeMode} />
          {status && (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              current session status <StatusBadge status={status} />
            </div>
          )}
        </>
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
