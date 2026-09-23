import { useEffect, useState } from "react";
import { api, extractError } from "../lib/api.ts";
import { Button } from "./ui/button.tsx";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover.tsx";
import { RealBrowserHelp } from "./RealBrowserHelp.tsx";
import { Tooltip, TooltipTrigger, TooltipContent } from "./ui/tooltip.tsx";
import { Settings2 } from "lucide-react";
import { cn } from "../lib/cn.ts";
import { ProviderModelPicker, useProviders, useModelsForProvider } from "./ProviderModelPicker.tsx";

// Provider/model for THIS session. Editable only while IDLE/FINISHED,
// matching db/sessions.ts's updateSessionSettings restriction — mid-run
// changes would desync the model call from in-flight checks.
export function ChatControls({
  sessionId,
  session,
  initialOpen,
  compacting,
  onCompactingChange,
}: {
  sessionId: string;
  session: {
    id: string;
    status: string;
    provider: string;
    model: string;
    reasoningEffort: string | null;
    realBrowserEnabled: boolean;
    heartbeatEnabled: boolean;
    heartbeatIntervalMinutes: number;
  };
  initialOpen?: boolean;
  // Lifted to the parent — Composer also needs to know while a compact request is in flight.
  compacting: boolean;
  onCompactingChange: (next: boolean) => void;
}) {
  const providers = useProviders();
  // Collapsed by default — set once per session, not touched per message.
  // initialOpen carries the user straight into the popover when this session
  // was just created for the sole purpose of setting its options (see the
  // pre-session "Settings" button below) — otherwise they'd click one button
  // to create the session, then land on a *different*, still-collapsed one.
  const [open, setOpen] = useState(initialOpen ?? false);

  // Tracked LOCALLY, not read straight from `session`: those settings writes
  // hit the DB directly with no event appended, so the SSE stream (which only
  // learns about session.status_changed) never picks up the change. Synced
  // from the prop only on session switch/reload (keyed on sessionId, not
  // `session` itself, which gets a new reference on every status change).
  const [provider, setProvider] = useState(session.provider);
  const [model, setModel] = useState(session.model);
  const models = useModelsForProvider(provider);
  const [reasoningEffort, setReasoningEffort] = useState(session.reasoningEffort);
  const [effortDraft, setEffortDraft] = useState(session.reasoningEffort ?? "");
  const [realBrowserEnabled, setRealBrowserEnabledState] = useState(session.realBrowserEnabled);
  const [heartbeatEnabled, setHeartbeatEnabledState] = useState(session.heartbeatEnabled);
  const [heartbeatIntervalMinutes, setHeartbeatIntervalMinutesState] = useState(session.heartbeatIntervalMinutes);
  const [error, setError] = useState("");
  const [compactNotice, setCompactNotice] = useState("");
  const editable = session.status === "IDLE" || session.status === "FINISHED";

  useEffect(() => {
    // `session` can still be the PREVIOUS session's object for a render or two
    // after `sessionId` (the URL param) changes — useSessionEvents resolves the
    // new snapshot asynchronously. Guard on session.id matching sessionId, and
    // re-run (via the session.id dep) once the correct snapshot lands, or this
    // copies the old session's settings into local state and never corrects it.
    if (session.id !== sessionId) return;
    setProvider(session.provider);
    setModel(session.model);
    setReasoningEffort(session.reasoningEffort);
    setEffortDraft(session.reasoningEffort ?? "");
    setRealBrowserEnabledState(session.realBrowserEnabled);
    setHeartbeatEnabledState(session.heartbeatEnabled);
    setHeartbeatIntervalMinutesState(session.heartbeatIntervalMinutes);
  }, [sessionId, session.id]);

  // Switching provider/model clears any stale reasoning effort server-side (db/sessions.ts's
  // updateSessionSettings) — synced back here too so the picker doesn't keep showing a value
  // that's no longer actually applied.
  async function changeProvider(next: string) {
    setError("");
    const res = await api.sessions[":id"].settings.$patch({ param: { id: sessionId }, json: { provider: next } });
    if (res.ok) {
      const body = await res.json() as { provider: string; reasoningEffort: string | null };
      setProvider(body.provider);
      setReasoningEffort(body.reasoningEffort);
      setEffortDraft(body.reasoningEffort ?? "");
    } else setError(await extractError(res, "failed to change provider"));
  }

  async function saveModel(next: string) {
    if (!next.trim()) return;
    setError("");
    const res = await api.sessions[":id"].settings.$patch({ param: { id: sessionId }, json: { model: next.trim() } });
    if (res.ok) {
      const body = await res.json() as { model: string; reasoningEffort: string | null };
      setModel(body.model);
      setReasoningEffort(body.reasoningEffort);
      setEffortDraft(body.reasoningEffort ?? "");
    } else setError(await extractError(res, "failed to change model"));
  }

  async function changeReasoningEffort(next: string | null) {
    setError("");
    const res = await api.sessions[":id"].settings.$patch({
      param: { id: sessionId },
      json: { reasoningEffort: next },
    });
    if (res.ok) {
      const body = await res.json() as { reasoningEffort: string | null };
      setReasoningEffort(body.reasoningEffort);
      setEffortDraft(body.reasoningEffort ?? "");
    } else setError(await extractError(res, "failed to change reasoning effort"));
  }

  async function toggleRealBrowser() {
    setError("");
    const res = await api.sessions[":id"]["real-browser"].$patch({
      param: { id: sessionId },
      json: { enabled: !realBrowserEnabled },
    });
    if (res.ok) setRealBrowserEnabledState((await res.json() as { realBrowserEnabled: boolean }).realBrowserEnabled);
    else setError(await extractError(res, "failed to toggle real-browser mode"));
  }

  async function toggleHeartbeat() {
    setError("");
    const res = await api.sessions[":id"].heartbeat.$patch({
      param: { id: sessionId },
      json: { enabled: !heartbeatEnabled, intervalMinutes: heartbeatIntervalMinutes },
    });
    if (res.ok) setHeartbeatEnabledState((await res.json() as { heartbeatEnabled: boolean }).heartbeatEnabled);
    else setError(await extractError(res, "failed to toggle heartbeat"));
  }

  async function compact() {
    setError("");
    setCompactNotice("");
    onCompactingChange(true);
    try {
      const res = await api.sessions[":id"].compact.$post({ param: { id: sessionId } });
      if (res.ok) {
        setCompactNotice("History compacted.");
      } else if (res.status === 400) {
        setCompactNotice("Nothing new to compact.");
      } else {
        setError(await extractError(res, "failed to compact history"));
      }
    } finally {
      onCompactingChange(false);
    }
  }

  async function saveHeartbeatInterval(minutes: number) {
    setError("");
    const res = await api.sessions[":id"].heartbeat.$patch({
      param: { id: sessionId },
      json: { enabled: heartbeatEnabled, intervalMinutes: minutes },
    });
    if (res.ok) setHeartbeatIntervalMinutesState((await res.json() as { heartbeatIntervalMinutes: number }).heartbeatIntervalMinutes);
    else setError(await extractError(res, "failed to change heartbeat interval"));
  }

  const currentModelOption = models.find((m) => m.id === model);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip>
        {/* PopoverTrigger must wrap the Button directly — asChild clones Radix's onClick/ref
            onto its single child, and a fixed-signature wrapper like a plain convenience
            component in between silently drops them, leaving the button unclickable. */}
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button variant="outline" size="sm" className="max-w-[65vw] gap-2 sm:max-w-none">
              <Settings2 className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate text-xs font-normal">
                {model}
                {realBrowserEnabled && " · real browser"}
                {heartbeatEnabled && " · heartbeat"}
              </span>
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent>Provider, model & browser settings for this chat</TooltipContent>
      </Tooltip>

      <PopoverContent>
        <div className="flex flex-col gap-4 text-xs">
          <section className="flex flex-col gap-2">
            <h3 className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Model</h3>

            <ProviderModelPicker
              providers={providers}
              models={models}
              provider={provider}
              model={model}
              disabled={!editable}
              onChangeProvider={changeProvider}
              onChangeModel={(next) => {
                setModel(next);
                saveModel(next);
              }}
            />

            {currentModelOption?.reasoning !== false &&
              (currentModelOption && currentModelOption.reasoningEffortOptions.length > 0 ? (
                <Select
                  value={reasoningEffort ?? "__unset"}
                  disabled={!editable}
                  onValueChange={(next) => changeReasoningEffort(next === "__unset" ? null : next)}
                >
                  <SelectTrigger className="text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__unset">Reasoning effort: unset</SelectItem>
                    {currentModelOption.reasoningEffortOptions.map((o) => (
                      <SelectItem key={o} value={o}>
                        Reasoning effort: {o}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <div className="flex flex-col gap-1">
                  <input
                    value={effortDraft}
                    disabled={!editable}
                    onChange={(e) => setEffortDraft(e.target.value)}
                    onBlur={() => effortDraft !== (reasoningEffort ?? "") && changeReasoningEffort(effortDraft.trim() || null)}
                    onKeyDown={(e) =>
                      e.key === "Enter" &&
                      effortDraft !== (reasoningEffort ?? "") &&
                      changeReasoningEffort(effortDraft.trim() || null)
                    }
                    placeholder="reasoning effort (e.g. low/medium/high) — blank to unset"
                    className="w-full rounded-md border border-border bg-transparent px-2 py-1 disabled:opacity-60"
                  />
                  <span className="text-muted-foreground">
                    Not in models.dev's catalog — valid values, if any, aren't known here. Clear to
                    fall back to the model's default.
                  </span>
                </div>
              ))}
          </section>

          <section className="flex flex-col gap-2 border-t border-border pt-3">
            <h3 className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Automation</h3>
            <button
              onClick={toggleRealBrowser}
              title="Off: the agent uses its own isolated, throwaway browser (no logins). On: attaches to your own logged-in browser via CDP instead — always risk-checked."
              className={cn(
                "rounded-md border px-2 py-1 text-left",
                realBrowserEnabled
                  ? "border-primary bg-primary/15 text-foreground"
                  : "border-border text-muted-foreground hover:bg-muted"
              )}
            >
              real browser: {realBrowserEnabled ? "on" : "off"}
            </button>
            <RealBrowserHelp />

            <div className="flex items-center gap-1">
              <button
                onClick={toggleHeartbeat}
                title="Wakes this conversation on an interval, continuing it with full history. Skipped while a run is in progress or waiting on your approval."
                className={cn(
                  "flex-1 rounded-md border px-2 py-1 text-left",
                  heartbeatEnabled
                    ? "border-primary bg-primary/15 text-foreground"
                    : "border-border text-muted-foreground hover:bg-muted"
                )}
              >
                heartbeat: {heartbeatEnabled ? `on, every ${heartbeatIntervalMinutes}m` : "off"}
              </button>
              {heartbeatEnabled && (
                <input
                  type="number"
                  min={1}
                  value={heartbeatIntervalMinutes}
                  onChange={(e) => setHeartbeatIntervalMinutesState(Number(e.target.value))}
                  onBlur={(e) => saveHeartbeatInterval(Number(e.target.value))}
                  className="w-14 rounded-md border border-border bg-transparent px-1 py-1 text-center"
                  title="Interval in minutes"
                />
              )}
            </div>
            <p className="text-muted-foreground">
              Heartbeat continues THIS conversation on an interval. Scheduled tasks (Schedule page)
              start a brand-new conversation each time instead.
            </p>
          </section>

          <section className="flex flex-col gap-2 border-t border-border pt-3">
            <h3 className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Session</h3>
            <button
              onClick={compact}
              disabled={!editable || compacting}
              title="Summarizes this conversation so far and continues from the summary — the full history stays visible, only what's sent to the model changes."
              className={cn(
                "rounded-md border px-2 py-1 text-left",
                "border-border text-muted-foreground",
                editable && !compacting ? "hover:bg-muted" : "opacity-60"
              )}
            >
              {compacting ? "Compacting…" : "Compact history"}
            </button>
            {compactNotice && <span className="text-muted-foreground">{compactNotice}</span>}
          </section>

          {error && <span className="text-destructive">{error}</span>}
        </div>
      </PopoverContent>
    </Popover>
  );
}
