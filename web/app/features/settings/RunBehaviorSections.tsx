import { FormSection } from "../../components/FormSection.tsx";
import { EnumSetting, NumberField } from "./fields.tsx";
import { useConfigSection } from "./useConfigSection.ts";

const AUTO_COMPACT_LABELS = {
  always: "Always",
  automated: "Automated runs only (scheduled, heartbeat)",
  never: "Never — always stop and ask",
};

const AUTO_CONTINUE_LABELS = {
  always: "Always",
  chat: "Chat runs only",
  never: "Never",
};

export function CompactionSection() {
  return (
    <EnumSetting
      field="auto_compact"
      labels={AUTO_COMPACT_LABELS}
      fallback="always"
      title="Compaction"
      description="What happens when a run's history no longer fits the model's context window."
      placeholder="Auto-compact"
    />
  );
}

export function AutoContinueSection() {
  return (
    <EnumSetting
      field="auto_continue"
      labels={AUTO_CONTINUE_LABELS}
      fallback="always"
      title="Auto-continue"
      description="When the model stops with a progress note instead of finishing, the classifier model checks whether the work looks unfinished and the run picks back up on its own, a limited number of times in a row."
      placeholder="Auto-continue"
    />
  );
}

interface RuntimeConfig {
  auth?: { session_ttl_minutes?: number };
  sessions?: { retention_days?: number };
  model?: { timeout_s?: number };
  agent?: {
    max_tool_retries?: number;
    max_model_retries?: number;
    loop_interval_seconds?: number;
  };
}

// loadConfig() is read live per request and run, so a save takes effect on the next login or run.
export function RuntimeSection() {
  const { value: cfg, save, error } = useConfigSection<RuntimeConfig>();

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
