import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { api } from "../lib/api.ts";
import { useSessionEvents } from "../lib/useSessionEvents.ts";
import { PageShell } from "../components/PageShell.tsx";
import { StatusBadge } from "../components/StatusBadge.tsx";
import { MessageBubble, type Bubble, type BubbleAttachment, type ArtifactBubble } from "../components/MessageBubble.tsx";
import { ChatList } from "../components/ChatList.tsx";
import { BrowserTakeoverPanel } from "../components/BrowserTakeoverPanel.tsx";
import { RealBrowserHelp } from "../components/RealBrowserHelp.tsx";
import { FilesPanel } from "../components/FilesPanel.tsx";
import { Button } from "../components/ui/button.tsx";
import { Textarea } from "../components/ui/textarea.tsx";
import { Card, CardContent } from "../components/ui/card.tsx";
import { Paperclip, Settings2, Eye, FolderOpen } from "lucide-react";
import { cn } from "../lib/cn.ts";
import { MODES } from "../lib/modes.ts";

const API_URL = import.meta.env.VITE_API_URL ?? "";

interface PendingAttachment extends BubbleAttachment {
  id: string;
}

// Mode/provider/model for THIS session. Editable only while IDLE/FINISHED,
// matching db/sessions.ts's updateSessionSettings restriction — mid-run
// changes would desync the model call from in-flight permission checks.
interface ModelOption {
  id: string;
  vision: boolean | null;
  contextLength: number | null;
  reasoning: boolean | null;
  reasoningEffortOptions: string[];
}

function ChatControls({
  sessionId,
  session,
  initialOpen,
}: {
  sessionId: string;
  session: {
    id: string;
    status: string;
    mode: string;
    provider: string;
    model: string;
    reasoningEffort: string | null;
    realBrowserEnabled: boolean;
    heartbeatEnabled: boolean;
    heartbeatIntervalMinutes: number;
  };
  initialOpen?: boolean;
}) {
  const [providers, setProviders] = useState<{ id: string; label?: string }[]>([]);
  const [models, setModels] = useState<ModelOption[]>([]);
  // Collapsed by default — set once per session, not touched per message.
  // initialOpen carries the user straight into the popover when this session
  // was just created for the sole purpose of setting its options (see the
  // pre-session "Settings" button below) — otherwise they'd click one button
  // to create the session, then land on a *different*, still-collapsed one.
  const [open, setOpen] = useState(initialOpen ?? false);
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(e: PointerEvent) {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  // Tracked LOCALLY, not read straight from `session`: those settings writes
  // hit the DB directly with no event appended, so the SSE stream (which only
  // learns about session.status_changed) never picks up the change. Synced
  // from the prop only on session switch/reload (keyed on sessionId, not
  // `session` itself, which gets a new reference on every status change).
  const [mode, setMode] = useState(session.mode);
  const [provider, setProvider] = useState(session.provider);
  const [model, setModel] = useState(session.model);
  const [reasoningEffort, setReasoningEffort] = useState(session.reasoningEffort);
  const [effortDraft, setEffortDraft] = useState(session.reasoningEffort ?? "");
  const [realBrowserEnabled, setRealBrowserEnabledState] = useState(session.realBrowserEnabled);
  const [heartbeatEnabled, setHeartbeatEnabledState] = useState(session.heartbeatEnabled);
  const [heartbeatIntervalMinutes, setHeartbeatIntervalMinutesState] = useState(session.heartbeatIntervalMinutes);
  const [saved, setSaved] = useState(true);
  const [error, setError] = useState("");
  const editable = session.status === "IDLE" || session.status === "FINISHED";

  useEffect(() => {
    // `session` can still be the PREVIOUS session's object for a render or two
    // after `sessionId` (the URL param) changes — useSessionEvents resolves the
    // new snapshot asynchronously. Guard on session.id matching sessionId, and
    // re-run (via the session.id dep) once the correct snapshot lands, or this
    // copies the old session's settings into local state and never corrects it.
    if (session.id !== sessionId) return;
    setMode(session.mode);
    setProvider(session.provider);
    setModel(session.model);
    setReasoningEffort(session.reasoningEffort);
    setEffortDraft(session.reasoningEffort ?? "");
    setRealBrowserEnabledState(session.realBrowserEnabled);
    setHeartbeatEnabledState(session.heartbeatEnabled);
    setHeartbeatIntervalMinutesState(session.heartbeatIntervalMinutes);
    setSaved(true);
  }, [sessionId, session.id]);

  useEffect(() => {
    api.providers.$get().then(async (r) => setProviders((await r.json()).providers));
  }, []);

  // Empty means this provider doesn't expose /v1/models; falls back to free-text entry.
  useEffect(() => {
    setModels([]);
    api.providers[":id"].models.$get({ param: { id: provider } }).then(async (r) => {
      if (r.ok) setModels((await r.json()).models);
    });
  }, [provider]);

  async function changeMode(next: string) {
    setError("");
    const res = await api.sessions[":id"].settings.$patch({
      param: { id: sessionId },
      json: { mode: next as "basic" | "ask" | "dangerous" },
    });
    const body = (await res.json()) as { mode: string } | { error: string };
    if ("mode" in body) setMode(body.mode);
    else setError(body.error ?? "failed to change mode");
  }

  // Switching provider/model clears any stale reasoning effort server-side (db/sessions.ts's
  // updateSessionSettings) — synced back here too so the picker doesn't keep showing a value
  // that's no longer actually applied.
  async function changeProvider(next: string) {
    setError("");
    const res = await api.sessions[":id"].settings.$patch({ param: { id: sessionId }, json: { provider: next } });
    const body = (await res.json()) as { provider: string; reasoningEffort: string | null } | { error: string };
    if ("provider" in body) {
      setProvider(body.provider);
      setReasoningEffort(body.reasoningEffort);
      setEffortDraft(body.reasoningEffort ?? "");
    } else setError(body.error ?? "failed to change provider");
  }

  async function saveModel(next: string) {
    if (!next.trim()) return;
    setError("");
    const res = await api.sessions[":id"].settings.$patch({ param: { id: sessionId }, json: { model: next.trim() } });
    const body = (await res.json()) as { model: string; reasoningEffort: string | null } | { error: string };
    if ("model" in body) {
      setModel(body.model);
      setReasoningEffort(body.reasoningEffort);
      setEffortDraft(body.reasoningEffort ?? "");
      setSaved(true);
    } else setError(body.error ?? "failed to change model");
  }

  async function changeReasoningEffort(next: string | null) {
    setError("");
    const res = await api.sessions[":id"].settings.$patch({
      param: { id: sessionId },
      json: { reasoningEffort: next },
    });
    const body = (await res.json()) as { reasoningEffort: string | null } | { error: string };
    if ("reasoningEffort" in body) {
      setReasoningEffort(body.reasoningEffort);
      setEffortDraft(body.reasoningEffort ?? "");
    } else setError(body.error ?? "failed to change reasoning effort");
  }

  async function toggleRealBrowser() {
    setError("");
    const res = await api.sessions[":id"]["real-browser"].$patch({
      param: { id: sessionId },
      json: { enabled: !realBrowserEnabled },
    });
    const body = (await res.json()) as { realBrowserEnabled: boolean } | { error: string };
    if ("realBrowserEnabled" in body) setRealBrowserEnabledState(body.realBrowserEnabled);
    else setError(body.error ?? "failed to toggle real-browser mode");
  }

  async function toggleHeartbeat() {
    setError("");
    const res = await api.sessions[":id"].heartbeat.$patch({
      param: { id: sessionId },
      json: { enabled: !heartbeatEnabled, intervalMinutes: heartbeatIntervalMinutes },
    });
    const body = (await res.json()) as { heartbeatEnabled: boolean; heartbeatIntervalMinutes: number } | { error: string };
    if ("heartbeatEnabled" in body) setHeartbeatEnabledState(body.heartbeatEnabled);
    else setError(body.error ?? "failed to toggle heartbeat");
  }

  async function saveHeartbeatInterval(minutes: number) {
    setError("");
    const res = await api.sessions[":id"].heartbeat.$patch({
      param: { id: sessionId },
      json: { enabled: heartbeatEnabled, intervalMinutes: minutes },
    });
    const body = (await res.json()) as { heartbeatIntervalMinutes: number } | { error: string };
    if ("heartbeatIntervalMinutes" in body) setHeartbeatIntervalMinutesState(body.heartbeatIntervalMinutes);
    else setError(body.error ?? "failed to change heartbeat interval");
  }

  const currentModelOption = models.find((m) => m.id === model);

  return (
    <div className="relative" ref={popoverRef}>
      <Button
        variant="outline"
        size="sm"
        onClick={() => setOpen((v) => !v)}
        className="max-w-[65vw] gap-2 sm:max-w-none"
        title="Mode, provider, model & browser settings for this chat"
      >
        <Settings2 className="h-3.5 w-3.5 shrink-0" />
        <span className="truncate text-xs font-normal">
          {mode} · {model}
          {realBrowserEnabled && " · real browser"}
          {heartbeatEnabled && " · heartbeat"}
        </span>
      </Button>

      {open && (
        <Card className="absolute left-0 right-auto z-20 mt-1 w-[min(22rem,90vw)] p-3 shadow-lg sm:left-auto sm:right-0">
          <div className="flex flex-col gap-2 text-xs">
            <div className="flex gap-1" title={editable ? "" : "Only changeable while idle or finished"}>
              {MODES.map((m) => (
                <button
                  key={m.id}
                  disabled={!editable}
                  onClick={() => changeMode(m.id)}
                  title={m.hint}
                  className={cn(
                    "rounded-md border px-2 py-1",
                    mode === m.id
                      ? "border-primary bg-primary/15 text-foreground"
                      : "border-border text-muted-foreground",
                    editable ? "hover:bg-muted" : "opacity-60"
                  )}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <select
              value={provider}
              disabled={!editable}
              onChange={(e) => changeProvider(e.target.value)}
              className="w-full rounded-md border border-border bg-transparent px-2 py-1 disabled:opacity-60"
            >
              {providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label || p.id}
                </option>
              ))}
            </select>

            {models.length > 0 ? (
              <select
                value={model}
                disabled={!editable}
                onChange={(e) => {
                  setModel(e.target.value);
                  saveModel(e.target.value);
                }}
                className="w-full rounded-md border border-border bg-transparent px-2 py-1 disabled:opacity-60"
              >
                {!currentModelOption && <option value={model}>{model}</option>}
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.id}
                    {m.vision ? " (vision)" : ""}
                  </option>
                ))}
              </select>
            ) : (
              <input
                value={model}
                disabled={!editable}
                onChange={(e) => {
                  setModel(e.target.value);
                  setSaved(false);
                }}
                onBlur={() => !saved && saveModel(model)}
                onKeyDown={(e) => e.key === "Enter" && !saved && saveModel(model)}
                placeholder="model id"
                className="w-full rounded-md border border-border bg-transparent px-2 py-1 disabled:opacity-60"
              />
            )}
            {currentModelOption?.contextLength && (
              <span className="text-muted-foreground" title="Detected context window">
                {Math.round(currentModelOption.contextLength / 1000)}k ctx
              </span>
            )}

            {currentModelOption?.reasoning !== false &&
              (currentModelOption && currentModelOption.reasoningEffortOptions.length > 0 ? (
                <select
                  value={reasoningEffort ?? ""}
                  disabled={!editable}
                  onChange={(e) => changeReasoningEffort(e.target.value || null)}
                  className="w-full rounded-md border border-border bg-transparent px-2 py-1 disabled:opacity-60"
                >
                  <option value="">Reasoning effort: unset</option>
                  {currentModelOption.reasoningEffortOptions.map((o) => (
                    <option key={o} value={o}>
                      Reasoning effort: {o}
                    </option>
                  ))}
                </select>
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

            {error && <span className="text-destructive">{error}</span>}
          </div>
        </Card>
      )}
    </div>
  );
}

export default function Chat() {
  // Session id lives in the URL (?session=...) — a reload must reattach to
  // the SAME session, not spin up a fresh one.
  const [searchParams, setSearchParams] = useSearchParams();
  const sessionId = searchParams.get("session");
  const [input, setInput] = useState("");
  const [pendingAttachments, setPendingAttachments] = useState<PendingAttachment[]>([]);
  const [attachError, setAttachError] = useState("");
  const [retryError, setRetryError] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [showBrowserPanel, setShowBrowserPanel] = useState(false);
  const [showFilesPanel, setShowFilesPanel] = useState(false);
  // Set right before the pre-session "Settings" button creates a session
  // purely so ChatControls has something to open — see ensureSessionId.
  const [openControlsOnCreate, setOpenControlsOnCreate] = useState(false);
  // Bumped after an edit/retry POST resolves, to force a full snapshot re-fetch — useSessionEvents
  // is dedup-only and never shrinks its event list on its own.
  const [resetKey, setResetKey] = useState(0);
  // Belt-and-suspenders client-side guard against a fast double-click firing two edit/retry
  // requests before the first one's response lands — the real fix is server-side (startRun.ts's
  // isRunning check), this just avoids a wasted, silently-dropped second request.
  const mutationInFlightRef = useRef(false);
  const { session, events } = useSessionEvents(sessionId, resetKey);
  // Matches routes/chat.ts's /retry guard exactly (blocks only RUNNING and
  // WAITING_FOR_CONFIRMATION) — deliberately NOT the narrower IDLE/FINISHED gate ChatControls
  // uses for settings, since recovering from ERROR is the primary reason this exists.
  const canEditOrRetry = !!session && session.status !== "RUNNING" && session.status !== "WAITING_FOR_CONFIRMATION";

  // Only offer the live-view toggle once this session has actually driven a browser.
  const hasUsedBrowser = useMemo(
    () => events.some((e) => e.payload.type === "tool.call" && (e.payload.toolName as string)?.startsWith("browser_")),
    [events]
  );

  // No eager session creation on mount — a session is created lazily, only
  // when there's an actual reason for one (sending a message or attaching a file).
  async function ensureSessionId(): Promise<string> {
    if (sessionId) return sessionId;
    const res = await api.sessions.$post({ json: {} });
    const created = await res.json();
    setSearchParams({ session: created.id }, { replace: true });
    return created.id;
  }

  async function sendRetry(seq: number, json: { text?: string }) {
    if (!sessionId || mutationInFlightRef.current) return;
    mutationInFlightRef.current = true;
    setRetryError("");
    try {
      const res = await api.sessions[":id"].messages[":seq"].retry.$post({ param: { id: sessionId, seq: String(seq) }, json });
      const body = (await res.json()) as { started: true } | { error: string };
      if ("error" in body) setRetryError(body.error);
      else setResetKey((k) => k + 1);
    } catch {
      setRetryError("failed to retry — check your connection");
    } finally {
      mutationInFlightRef.current = false;
    }
  }

  async function editMessage(seq: number, text: string) {
    await sendRetry(seq, { text });
  }

  async function retryFrom(seq: number) {
    await sendRetry(seq, {});
  }

  const { bubbles, filesRefreshKey } = useMemo(() => {
    const out: Bubble[] = [];
    const toolIndexByCallId = new Map<string, number>();
    let pendingDelta = "";
    let pendingDeltaSeq: number | undefined;
    let filesRefreshKey = 0;
    // seq of the most recent user.message seen so far — every bubble pushed after it belongs to
    // that turn and retries against it, the same way edit works on any past user message, not
    // just the last one. (Previously this only tracked the LAST user.message in the whole
    // conversation, so retry silently only worked on the trailing turn — inconsistent with edit,
    // and confusing when an earlier turn needed a redo.)
    let currentTurnAnchorSeq: number | undefined;
    const flushDelta = (fallbackSeq: number) => {
      if (!pendingDelta) return;
      out.push({ role: "assistant", text: pendingDelta, streaming: true, seq: pendingDeltaSeq ?? fallbackSeq });
      pendingDelta = "";
      pendingDeltaSeq = undefined;
    };
    for (const event of events) {
      const p = event.payload;
      if (p.type === "user.message") {
        flushDelta(event.seq);
        currentTurnAnchorSeq = event.seq;
        out.push({
          role: "user",
          text: p.text as string,
          attachments: p.attachments as BubbleAttachment[] | undefined,
          seq: event.seq,
          editable: canEditOrRetry,
          onEdit: editMessage,
        });
      } else if (p.type === "assistant.delta") {
        pendingDeltaSeq ??= event.seq;
        pendingDelta += p.text as string;
      } else if (p.type === "assistant.message") {
        pendingDelta = "";
        pendingDeltaSeq = undefined;
        out.push({
          role: "assistant",
          text: p.text as string,
          seq: event.seq,
          retryTargetSeq: canEditOrRetry ? currentTurnAnchorSeq : undefined,
          onRetry: retryFrom,
        });
      } else if (p.type === "tool.call") {
        flushDelta(event.seq);
        toolIndexByCallId.set(p.callId as string, out.length);
        out.push({
          role: "tool",
          callId: p.callId as string,
          toolName: p.toolName as string,
          args: p.args,
          status: "running",
          seq: event.seq,
          retryTargetSeq: canEditOrRetry ? currentTurnAnchorSeq : undefined,
          onRetry: retryFrom,
        });
      } else if (p.type === "tool.result") {
        filesRefreshKey++;
        const idx = toolIndexByCallId.get(p.callId as string);
        if (idx !== undefined) {
          const existing = out[idx] as Extract<Bubble, { role: "tool" }>;
          out[idx] = { ...existing, result: p.result, isError: p.isError as boolean, status: "done" };
        }
      } else if (p.type === "artifact") {
        filesRefreshKey++;
        flushDelta(event.seq);
        out.push({
          role: "artifact",
          kind: p.kind as ArtifactBubble["kind"],
          title: p.title as string | undefined,
          content: p.content as string | undefined,
          path: p.path as string | undefined,
          seq: event.seq,
        });
      }
    }
    flushDelta(events[events.length - 1]?.seq ?? 0);

    return { bubbles: out, filesRefreshKey };
  }, [events, canEditOrRetry, sessionId]);

  const pendingApproval = useMemo(() => {
    if (session?.status !== "WAITING_FOR_CONFIRMATION") return null;
    for (let i = events.length - 1; i >= 0; i--) {
      if (events[i].payload.type === "approval.requested") return events[i].payload;
    }
    return undefined;
  }, [events, session?.status]);

  // Auto-scroll: land on the latest message on open/switch, then keep
  // following new content unless the user has scrolled up to read history.
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);
  // A programmatic scrollTop assignment still fires a native "scroll" event;
  // without this flag handleScroll can read a stale scrollHeight and
  // permanently flip stickToBottomRef false. Set right before we scroll
  // ourselves; handleScroll consumes and ignores exactly one such event.
  const ignoreNextScrollRef = useRef(false);

  function scrollToBottom() {
    const el = scrollRef.current;
    if (!el) return;
    ignoreNextScrollRef.current = true;
    el.scrollTop = el.scrollHeight;
  }

  function handleScroll() {
    if (ignoreNextScrollRef.current) {
      ignoreNextScrollRef.current = false;
      return;
    }
    const el = scrollRef.current;
    if (!el) return;
    stickToBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 96;
  }

  useLayoutEffect(() => {
    stickToBottomRef.current = true;
    scrollToBottom();
  }, [sessionId]);

  useEffect(() => {
    if (stickToBottomRef.current) scrollToBottom();
  }, [bubbles]);

  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [input]);

  async function send() {
    if (!input.trim() && pendingAttachments.length === 0) return;
    const text = input;
    setInput("");
    setPendingAttachments([]); // server pops its own pending list on send
    const id = await ensureSessionId();
    await api.sessions[":id"].messages.$post({ param: { id }, json: { text } });
  }

  async function attach(file: File) {
    setAttachError("");
    const id = await ensureSessionId();
    const form = new FormData();
    form.append("file", file);
    const res = await fetch(`${API_URL}/api/sessions/${id}/upload`, {
      method: "POST",
      credentials: "include",
      body: form,
    });
    if (res.ok) {
      const meta = await res.json();
      setPendingAttachments((prev) => [...prev, meta]);
    } else {
      const body = await res.json().catch(() => ({}));
      setAttachError(body.error ?? "failed to attach file");
    }
  }

  async function removeAttachment(id: string) {
    if (!sessionId) return;
    setPendingAttachments((prev) => prev.filter((a) => a.id !== id));
    await api.sessions[":id"].upload[":attachmentId"].$delete({ param: { id: sessionId, attachmentId: id } });
  }


  async function stop() {
    if (!sessionId) return;
    setAttachError("");
    const res = await api.sessions[":id"].stop.$post({ param: { id: sessionId } });
    const { stopped } = await res.json();
    if (!stopped) setAttachError("Stop failed — no run in progress for this session.");
  }

  async function decide(approved: boolean) {
    if (!sessionId || !pendingApproval) return;
    await api.sessions[":id"].approvals[":callId"].$post({
      param: { id: sessionId, callId: pendingApproval.callId as string },
      json: { approved, scope: "once" },
    });
  }

  const hasPendingApprovalCard = !!pendingApproval;

  return (
    <PageShell wide fill>
      <div className="flex min-h-0 flex-1 gap-4">
        {/* Persistent sidebar, lg:+ only — mobile gets the toggle-panel below (ChatList's "panel" variant). */}
        <aside className="hidden w-56 shrink-0 border-r border-border pr-4 lg:flex lg:flex-col xl:w-64">
          <ChatList activeSessionId={sessionId} variant="sidebar" />
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <div className="mb-3 flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
            <div className="flex min-w-0 items-center gap-2">{session && <StatusBadge status={session.status} />}</div>

            <div className="flex flex-wrap items-center gap-2">
              {sessionId && hasUsedBrowser && !(pendingApproval?.capability === "browser_takeover") && (
                <Button size="sm" variant="outline" onClick={() => setShowBrowserPanel((v) => !v)} className="gap-2">
                  <Eye className="h-3.5 w-3.5" />
                  {showBrowserPanel ? "Hide browser" : "View browser"}
                </Button>
              )}
              {sessionId && (
                <Button size="sm" variant="outline" onClick={() => setShowFilesPanel((v) => !v)} className="gap-2">
                  <FolderOpen className="h-3.5 w-3.5" />
                  {showFilesPanel ? "Hide files" : "Files"}
                </Button>
              )}
              {sessionId && session && (
                <ChatControls sessionId={sessionId} session={session} initialOpen={openControlsOnCreate} />
              )}
              {!sessionId && (
                <Button
                  size="sm"
                  variant="outline"
                  className="gap-2"
                  title="Mode, provider, model & browser settings for this chat"
                  onClick={async () => {
                    setOpenControlsOnCreate(true);
                    await ensureSessionId();
                  }}
                >
                  <Settings2 className="h-3.5 w-3.5" />
                  Settings
                </Button>
              )}
            </div>
          </div>

          {/* Mobile chat switcher — the sidebar above is lg:+ only. */}
          <div className="shrink-0 lg:hidden">
            <ChatList activeSessionId={sessionId} variant="panel" />
          </div>

          {showBrowserPanel && sessionId && hasUsedBrowser && !(pendingApproval?.capability === "browser_takeover") && (
            <div className="mb-3 shrink-0">
              <BrowserTakeoverPanel sessionId={sessionId} interactive={session?.status !== "RUNNING"} />
            </div>
          )}

          {showFilesPanel && sessionId && (
            <div className="mb-3 shrink-0 rounded-lg border border-border">
              <FilesPanel sessionId={sessionId} refreshKey={filesRefreshKey} />
            </div>
          )}

          {/* The only element that scrolls — composer stays pinned below it. */}
          <div ref={scrollRef} onScroll={handleScroll} className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto py-3">
            {bubbles.length === 0 && (
              <div className="flex flex-1 items-center justify-center">
                <p className="text-sm text-muted-foreground">Send a message to start this chat.</p>
              </div>
            )}
            {bubbles.map((b) => (
              <MessageBubble key={b.seq} {...b} sessionId={sessionId ?? ""} />
            ))}
          </div>

          {/* Everything below here is pinned — approvals, attachments and
              the composer stay visible without scrolling the conversation. */}
          <div className={cn("shrink-0", hasPendingApprovalCard ? "pt-1" : "border-t border-border pt-3")}>
            {pendingApproval && pendingApproval.capability === "browser_takeover" && (
              <Card className="mb-3 border-warning/40 bg-warning/10">
                <CardContent className="flex flex-col gap-3 pt-4">
                  <span className="text-sm">
                    The agent needs you to take over the browser:{" "}
                    <strong>{(pendingApproval.args as { reason?: string })?.reason ?? "manual step required"}</strong>
                  </span>
                  {sessionId && <BrowserTakeoverPanel sessionId={sessionId} interactive />}
                  <div className="flex justify-end">
                    <Button size="sm" onClick={() => decide(true)}>
                      Done — continue
                    </Button>
                  </div>
                </CardContent>
              </Card>
            )}

            {pendingApproval && pendingApproval.capability !== "browser_takeover" && (
              <Card className="mb-3 border-warning/40 bg-warning/10">
                <CardContent className="flex items-center justify-between gap-3 pt-4">
                  <span className="text-sm">
                    Approve <strong>{pendingApproval.toolName as string}</strong>?
                    {(pendingApproval as { reason?: string }).reason && (
                      <span className="block text-xs text-muted-foreground">
                        {(pendingApproval as { reason?: string }).reason}
                      </span>
                    )}
                  </span>
                  <div className="flex shrink-0 gap-2">
                    <Button size="sm" onClick={() => decide(true)}>
                      Approve
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => decide(false)}>
                      Deny
                    </Button>
                  </div>
                </CardContent>
              </Card>
            )}

            {pendingAttachments.length > 0 && (
              <div className="mb-2 flex flex-wrap gap-2">
                {pendingAttachments.map((a) => (
                  <span
                    key={a.id}
                    className="flex items-center gap-1 rounded-md border border-border bg-muted px-2 py-1 text-xs"
                  >
                    {a.filename}
                    <button
                      onClick={() => removeAttachment(a.id)}
                      className="text-muted-foreground hover:text-foreground"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
            {attachError && <p className="mb-2 text-sm text-destructive">{attachError}</p>}
            {retryError && <p className="mb-2 text-sm text-destructive">{retryError}</p>}

            <div className="flex items-end gap-2">
              <input
                ref={fileInputRef}
                type="file"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) attach(file);
                  e.target.value = "";
                }}
              />
              <Button
                variant="outline"
                onClick={() => fileInputRef.current?.click()}
                disabled={!!pendingApproval}
                title="Attach a file"
              >
                <Paperclip className="h-4 w-4" />
              </Button>
              <Textarea
                ref={inputRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    send();
                  }
                }}
                placeholder={pendingApproval ? "Resolve the pending approval first…" : "Message cortex…"}
                disabled={!!pendingApproval}
              />
              <Button onClick={send} disabled={!!pendingApproval}>
                Send
              </Button>
              {session?.status === "RUNNING" && (
                <Button variant="destructive" onClick={stop}>
                  Stop
                </Button>
              )}
            </div>
          </div>
        </div>
      </div>
    </PageShell>
  );
}
