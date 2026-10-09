import { FormSection } from "../../components/FormSection.tsx";
import { SettingSwitch } from "../../components/SettingSwitch.tsx";
import { useConfigSection } from "./useConfigSection.ts";

// An older config holds "always", "automated" or "never": "never" reads as off, the others as on.
export function CompactionSection() {
  const { value: cfg, save, error } = useConfigSection<{ agent?: { auto_compact?: boolean | string } }>(
    "failed to change the compaction setting"
  );
  const current = cfg?.agent?.auto_compact;
  return (
    <FormSection title="Compaction" error={error}>
      <div className="max-w-xl">
        <SettingSwitch
          label="Summarize older history and keep going"
          hint="When a chat's history outgrows the model's context window. When off, the run stops with an error."
          checked={current !== false && current !== "never"}
          disabled={!cfg}
          onChange={async (checked) => {
            if (!(await save({ agent: { auto_compact: checked } }))) return false;
          }}
        />
      </div>
    </FormSection>
  );
}
