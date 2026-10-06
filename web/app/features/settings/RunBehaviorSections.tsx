import { FormSection } from "../../components/FormSection.tsx";
import { Checkbox } from "../../components/ui/checkbox.tsx";
import { EnumSetting } from "./fields.tsx";
import { useConfigSection } from "./useConfigSection.ts";

const AUTO_CONTINUE_LABELS = {
  always: "Always",
  chat: "Chat runs only",
  never: "Never",
};

// An older config holds "always", "automated" or "never": "never" reads as off, the others as on.
export function CompactionSection() {
  const { value: cfg, save, error } = useConfigSection<{ agent?: { auto_compact?: boolean | string } }>(
    "failed to change compaction setting"
  );
  const current = cfg?.agent?.auto_compact;
  return (
    <FormSection
      title="Compaction"
      description="What happens when a run's history no longer fits the model's context window."
      error={error}
    >
      <label className="flex items-center gap-2 text-sm">
        <Checkbox
          checked={current !== false && current !== "never"}
          disabled={!cfg}
          onCheckedChange={(checked) => save({ agent: { auto_compact: checked === true } })}
        />
        Summarize older history and keep going. When off, the run stops with an error.
      </label>
    </FormSection>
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

export function CrossSessionSection() {
  const { value: cfg, save, error } = useConfigSection<{ sessions?: { cross_session?: boolean } }>(
    "failed to change the cross-session setting"
  );
  return (
    <FormSection
      title="Cross-session access"
      description="Lets a session search the history of your other chats, read files from their session data, and use the shared folder. Search and file tools change on the next run; the shared folder changes when a session's sandbox next starts. Memory is not affected."
      error={error}
    >
      <label className="flex items-center gap-2 text-sm">
        <Checkbox
          checked={cfg?.sessions?.cross_session !== false}
          disabled={!cfg}
          onCheckedChange={(checked) => save({ sessions: { cross_session: checked === true } })}
        />
        Allow sessions to reach other chats and the shared folder
      </label>
    </FormSection>
  );
}
