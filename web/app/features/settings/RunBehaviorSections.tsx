import { EnumSetting } from "./fields.tsx";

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
