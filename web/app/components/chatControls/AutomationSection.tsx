import { useEffect, useState } from "react";
import { Field } from "../Field.tsx";
import { SectionLabel } from "../SectionLabel.tsx";
import { ToggleChip } from "../ToggleChip.tsx";
import { Input } from "../ui/input.tsx";

export function AutomationSection({
  realBrowserEnabled,
  heartbeatEnabled,
  heartbeatIntervalMinutes,
  onToggleRealBrowser,
  onToggleHeartbeat,
  onChangeInterval,
}: {
  realBrowserEnabled: boolean;
  heartbeatEnabled: boolean;
  heartbeatIntervalMinutes: number;
  onToggleRealBrowser: () => void;
  onToggleHeartbeat: () => void;
  onChangeInterval: (minutes: number) => void;
}) {
  const [intervalDraft, setIntervalDraft] = useState(String(heartbeatIntervalMinutes));
  useEffect(() => setIntervalDraft(String(heartbeatIntervalMinutes)), [heartbeatIntervalMinutes]);

  // Accepts whole minutes of at least 1; anything else snaps back to the saved value.
  function commitInterval() {
    const minutes = Number(intervalDraft);
    if (Number.isInteger(minutes) && minutes >= 1) {
      if (minutes !== heartbeatIntervalMinutes) onChangeInterval(minutes);
    } else {
      setIntervalDraft(String(heartbeatIntervalMinutes));
    }
  }

  return (
    <section className="flex flex-col gap-2 border-t border-border pt-3">
      <SectionLabel>Automation</SectionLabel>
      <ToggleChip pressed={realBrowserEnabled} onClick={onToggleRealBrowser} className="w-full">
        real browser: {realBrowserEnabled ? "on" : "off"}
      </ToggleChip>
      <p className="text-muted-foreground">
        Off: the agent uses its own isolated, throwaway browser (no logins). On: attaches to your own logged-in
        browser via CDP instead — always risk-checked. To enable it, fully quit a Chromium-based browser and relaunch
        it with <code className="rounded bg-muted px-1">--remote-debugging-port=9222</code>.
      </p>

      <div className="flex items-center gap-1">
        <ToggleChip pressed={heartbeatEnabled} onClick={onToggleHeartbeat} className="flex-1">
          heartbeat: {heartbeatEnabled ? `on, every ${heartbeatIntervalMinutes}m` : "off"}
        </ToggleChip>
        {heartbeatEnabled && (
          <Field label="Heartbeat interval in minutes" hideLabel>
            <Input
              type="number"
              min={1}
              step={1}
              value={intervalDraft}
              onChange={(e) => setIntervalDraft(e.target.value)}
              onBlur={commitInterval}
              className="h-8 w-16 px-1 text-center md:text-xs"
            />
          </Field>
        )}
      </div>
      <p className="text-muted-foreground">
        Heartbeat continues THIS conversation on an interval with full history, and is skipped while a run is in
        progress or waiting on your approval. Scheduled tasks (Schedule page) start a brand-new conversation each
        time instead.
      </p>
    </section>
  );
}
