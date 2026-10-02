import { useEffect, useState } from "react";
import { Settings2 } from "lucide-react";
import { api, errorMessage, extractError } from "../lib/api.ts";
import { isEditableStatus } from "../lib/sessionStatus.ts";
import type { SnapshotSession } from "../lib/sessionStream.ts";
import { AutomationSection } from "./chatControls/AutomationSection.tsx";
import { ModelSection } from "./chatControls/ModelSection.tsx";
import { Notice } from "./Notice.tsx";
import { useProviders, useModelsForProvider } from "./ProviderModelPicker.tsx";
import { SectionLabel } from "./SectionLabel.tsx";
import { ToggleChip } from "./ToggleChip.tsx";
import { Button } from "./ui/button.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover.tsx";
import { Tooltip, TooltipTrigger, TooltipContent } from "./ui/tooltip.tsx";

type LocalSettings = Pick<
  SnapshotSession,
  "provider" | "model" | "reasoningEffort" | "realBrowserEnabled" | "heartbeatEnabled" | "heartbeatIntervalMinutes"
>;

const pickSettings = (s: SnapshotSession): LocalSettings => ({
  provider: s.provider,
  model: s.model,
  reasoningEffort: s.reasoningEffort,
  realBrowserEnabled: s.realBrowserEnabled,
  heartbeatEnabled: s.heartbeatEnabled,
  heartbeatIntervalMinutes: s.heartbeatIntervalMinutes,
});

// Provider and model for THIS session, editable only while IDLE or FINISHED (the server rejects
// changes mid-run).
export function ChatControls({
  sessionId,
  session,
  initialOpen,
  compacting,
  onCompactingChange,
}: {
  sessionId: string;
  session: SnapshotSession;
  // Opens the popover straight away when the session was just created to set its options.
  initialOpen?: boolean;
  // Lifted to the parent: Composer also needs to know while a compact request is in flight.
  compacting: boolean;
  onCompactingChange: (next: boolean) => void;
}) {
  const providers = useProviders();
  const [open, setOpen] = useState(initialOpen ?? false);
  // Kept locally because settings writes append no event, so the SSE stream never reports them.
  const [local, setLocal] = useState<LocalSettings>(pickSettings(session));
  const [error, setError] = useState("");
  const [compactNotice, setCompactNotice] = useState("");
  const models = useModelsForProvider(local.provider);
  const editable = isEditableStatus(session.status);

  useEffect(() => {
    // `session` can still be the previous session's object for a render after `sessionId` changes;
    // wait for the matching snapshot before copying.
    if (session.id !== sessionId) return;
    setLocal(pickSettings(session));
  }, [sessionId, session.id]);

  const merge = (patch: Partial<LocalSettings>) => setLocal((prev) => ({ ...prev, ...patch }));

  async function patch<T>(call: () => Promise<Response>, onOk: (body: T) => void, fallback: string) {
    setError("");
    try {
      const res = await call();
      if (res.ok) onOk((await res.json()) as T);
      else setError(await extractError(res, fallback));
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  const patchSettings = (json: { provider?: string; model?: string; reasoningEffort?: string | null }, fallback: string) =>
    patch<Pick<LocalSettings, "provider" | "model" | "reasoningEffort">>(
      () => api.sessions[":id"].settings.$patch({ param: { id: sessionId }, json }),
      // The server clears a stale reasoning effort when the provider or model changes.
      (body) => merge({ provider: body.provider, model: body.model, reasoningEffort: body.reasoningEffort }),
      fallback
    );

  const patchHeartbeat = (json: { enabled: boolean; intervalMinutes: number }, fallback: string) =>
    patch<Pick<LocalSettings, "heartbeatEnabled" | "heartbeatIntervalMinutes">>(
      () => api.sessions[":id"].heartbeat.$patch({ param: { id: sessionId }, json }),
      (body) => merge({ heartbeatEnabled: body.heartbeatEnabled, heartbeatIntervalMinutes: body.heartbeatIntervalMinutes }),
      fallback
    );

  const toggleRealBrowser = () =>
    patch<{ realBrowserEnabled: boolean }>(
      () => api.sessions[":id"]["real-browser"].$patch({ param: { id: sessionId }, json: { enabled: !local.realBrowserEnabled } }),
      (body) => merge({ realBrowserEnabled: body.realBrowserEnabled }),
      "failed to toggle real-browser mode"
    );

  async function compact() {
    setError("");
    setCompactNotice("");
    onCompactingChange(true);
    try {
      const res = await api.sessions[":id"].compact.$post({ param: { id: sessionId } });
      if (res.ok) setCompactNotice("History compacted.");
      else if (res.status === 400) setCompactNotice("Nothing new to compact.");
      else setError(await extractError(res, "failed to compact history"));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      onCompactingChange(false);
    }
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip>
        {/* PopoverTrigger must wrap the Button directly: asChild clones onClick/ref onto its single child. */}
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button variant="outline" size="sm" className="max-w-[65vw] gap-2 sm:max-w-none">
              <Settings2 className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate text-xs font-normal">
                {local.model}
                {local.realBrowserEnabled && " · real browser"}
                {local.heartbeatEnabled && " · heartbeat"}
              </span>
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent>Provider, model & browser settings for this chat</TooltipContent>
      </Tooltip>

      <PopoverContent>
        <div className="flex flex-col gap-4 text-xs">
          <ModelSection
            providers={providers}
            models={models}
            provider={local.provider}
            model={local.model}
            reasoningEffort={local.reasoningEffort}
            editable={editable}
            onChangeProvider={(next) => patchSettings({ provider: next }, "failed to change provider")}
            onChangeModel={(next) => next.trim() && patchSettings({ model: next.trim() }, "failed to change model")}
            onChangeEffort={(next) => patchSettings({ reasoningEffort: next }, "failed to change reasoning effort")}
          />

          <AutomationSection
            realBrowserEnabled={local.realBrowserEnabled}
            heartbeatEnabled={local.heartbeatEnabled}
            heartbeatIntervalMinutes={local.heartbeatIntervalMinutes}
            onToggleRealBrowser={toggleRealBrowser}
            onToggleHeartbeat={() =>
              patchHeartbeat(
                { enabled: !local.heartbeatEnabled, intervalMinutes: local.heartbeatIntervalMinutes },
                "failed to toggle heartbeat"
              )
            }
            onChangeInterval={(minutes) =>
              patchHeartbeat({ enabled: local.heartbeatEnabled, intervalMinutes: minutes }, "failed to change heartbeat interval")
            }
          />

          <section className="flex flex-col gap-2 border-t border-border pt-3">
            <SectionLabel>Session</SectionLabel>
            <ToggleChip onClick={compact} disabled={!editable || compacting}>
              {compacting ? "Compacting…" : "Compact history"}
            </ToggleChip>
            <p className="text-muted-foreground">
              Summarizes this conversation so far and continues from the summary — the full history stays visible, only
              what's sent to the model changes.
            </p>
            <Notice variant="muted" className="text-xs">{compactNotice}</Notice>
          </section>

          <Notice>{error}</Notice>
        </div>
      </PopoverContent>
    </Popover>
  );
}
