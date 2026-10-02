import { FormSection } from "../../components/FormSection.tsx";
import { TextField } from "./fields.tsx";
import { useConfigSection } from "./useConfigSection.ts";

interface IdentityConfig {
  identity?: { name?: string; timezone?: string };
}

function detectTimezone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
}

// Shown to the model in its system prompt; unset fields are omitted from it.
export function IdentitySection() {
  const { value: cfg, save, error } = useConfigSection<IdentityConfig>("failed to save identity");
  return (
    <FormSection title="Identity" description="Who the agent is talking to — shown to it directly, not inferred." error={error}>
      <div className="flex max-w-xl flex-wrap gap-4">
        <TextField label="Name" value={cfg?.identity?.name} onSave={(v) => save({ identity: { name: v } })} />
        <TextField
          label="Timezone"
          value={cfg?.identity?.timezone}
          placeholder={detectTimezone()}
          onSave={(v) => save({ identity: { timezone: v } })}
        />
      </div>
    </FormSection>
  );
}
