import { useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { api, extractError } from "../lib/api.ts";
import { APP_NAME } from "../lib/appName.ts";
import { useSessionEvents, type SessionEvent } from "../lib/useSessionEvents.ts";
import { useAutosizeTextarea } from "../lib/useAutosizeTextarea.ts";
import { isAwaitingApproval } from "../lib/sessionStatus.ts";
import { reduceEvents } from "../lib/chatReducer/index.ts";
import { PageShell } from "../components/PageShell.tsx";
import { StatusBadge } from "../components/StatusBadge.tsx";
import { MessageBubble } from "../components/MessageBubble.tsx";
import { ChatList } from "../components/ChatList.tsx";
import { StatusLine } from "../components/StatusLine.tsx";
import { Composer } from "../components/Composer.tsx";
import { ApprovalCard } from "../components/ApprovalCard.tsx";
import { Notice } from "../components/Notice.tsx";
import { RemovableChip } from "../components/RemovableChip.tsx";
import { Button } from "../components/ui/button.tsx";
import { SimpleTooltip } from "../components/ui/tooltip.tsx";
import { Play, Settings2, Upload, WifiOff } from "lucide-react";
import { cn } from "../lib/cn.ts";
import { ChatHeaderActions, type Panel } from "../features/chat/ChatHeaderActions.tsx";
import { ChatPanels } from "../features/chat/ChatPanels.tsx";
import { useAttachments } from "../features/chat/useAttachments.ts";
import { useFileDrop } from "../features/chat/useFileDrop.ts";
import { useStickToBottom } from "../features/chat/useStickToBottom.ts";

type PendingApproval = Extract<SessionEvent["payload"], { type: "approval.requested" }>;

const NO_PANELS: Record<Panel, boolean> = { browser: false, files: false, terminal: false, processes: false };

export default function Chat() {
  // The session id lives in the URL so a reload reattaches to the same session.
  const [searchParams, setSearchParams] = useSearchParams();
  const sessionId = searchParams.get("session");
  const [input, setInput] = useState("");
  const [actionError, setActionError] = useState("");
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [openPanels, setOpenPanels] = useState(NO_PANELS);
  // Set just before the pre-session Settings button creates a session purely so ChatControls has something to open.
  const [openControlsOnCreate, setOpenControlsOnCreate] = useState(false);
  // Lifted from ChatControls so the composer is also blocked while a compact request is in flight.
  const [compacting, setCompacting] = useState(false);
  // Client-side guard against a double-click firing two edit/retry requests; the server also rejects the second.
  const mutationInFlightRef = useRef(false);
  const { session, events, connected } = useSessionEvents(sessionId);
  // Matches the server's /retry guard: only RUNNING and WAITING_FOR_CONFIRMATION block, so ERROR can be retried.
  const canEditOrRetry = !!session && session.status !== "RUNNING" && !isAwaitingApproval(session.status);

  useAutosizeTextarea(inputRef, input);

  // No session exists until there is a reason for one: sending a message, attaching a file, or opening settings.
  async function ensureSessionId(): Promise<string> {
    if (sessionId) return sessionId;
    const res = await api.sessions.$post({ json: {} });
    if (!res.ok) throw new Error(await extractError(res, "failed to start a chat"));
    const created = await res.json();
    setSearchParams({ session: created.id }, { replace: true });
    return created.id;
  }

  const { attachments, error: attachError, attach, remove: removeAttachment, setAttachments } = useAttachments(
    sessionId,
    ensureSessionId
  );

  async function sendRetry(seq: number, json: { text?: string }) {
    if (!sessionId || mutationInFlightRef.current) return;
    mutationInFlightRef.current = true;
    setActionError("");
    try {
      const res = await api.sessions[":id"].messages[":seq"].retry.$post({ param: { id: sessionId, seq: String(seq) }, json });
      if (!res.ok) setActionError(await extractError(res, "failed to retry"));
    } catch {
      setActionError("failed to retry — check your connection");
    } finally {
      mutationInFlightRef.current = false;
    }
  }

  async function resume() {
    if (!sessionId || mutationInFlightRef.current) return;
    mutationInFlightRef.current = true;
    setActionError("");
    try {
      const res = await api.sessions[":id"].resume.$post({ param: { id: sessionId } });
      if (!res.ok) setActionError(await extractError(res, "failed to resume"));
    } catch {
      setActionError("failed to resume — check your connection");
    } finally {
      mutationInFlightRef.current = false;
    }
  }

  const editMessage = (seq: number, text: string) => sendRetry(seq, { text });
  const retryFrom = (seq: number) => sendRetry(seq, {});

  const { bubbles, filesRefreshKey } = useMemo(
    () => reduceEvents(events, { canEditOrRetry, editMessage, retryFrom }),
    [events, canEditOrRetry, sessionId]
  );

  const pendingApproval = useMemo((): PendingApproval | null => {
    if (!isAwaitingApproval(session?.status)) return null;
    for (let i = events.length - 1; i >= 0; i--) {
      const payload = events[i].payload;
      if (payload.type === "approval.requested") return payload;
    }
    return null;
  }, [events, session?.status]);

  // The browser and processes toggles appear only once the session has used them.
  const hasUsedBrowser = useMemo(
    () => events.some((e) => e.payload.type === "tool.call" && e.payload.toolName.startsWith("browser_")),
    [events]
  );
  const hasSpawnedProcess = useMemo(() => events.some((e) => e.payload.type === "process.spawned"), [events]);
  const takeoverPending = pendingApproval?.toolName === "browser_request_takeover";
  const available: Record<Panel, boolean> = {
    browser: !!sessionId && hasUsedBrowser && !takeoverPending,
    files: !!sessionId,
    terminal: !!sessionId,
    processes: !!sessionId && hasSpawnedProcess,
  };

  const { scrollRef, onScroll } = useStickToBottom(sessionId, bubbles);

  // Set while a failed send's message sits back in the input, so re-sending the same text is the same request.
  const failedSendRef = useRef<{ requestId: string; text: string } | null>(null);

  const inputDisabled = !!pendingApproval || compacting;
  const { getRootProps, isDragActive, onPaste } = useFileDrop(attach, !inputDisabled);

  async function send() {
    const text = input;
    const sentAttachments = attachments;
    if (!text.trim() && sentAttachments.length === 0) return;
    setInput("");
    setAttachments([]); // the server pops its own pending list on send
    setActionError("");
    try {
      const id = await ensureSessionId();
      const requestId = failedSendRef.current?.text === text ? failedSendRef.current.requestId : crypto.randomUUID();
      failedSendRef.current = { requestId, text };
      const res = await api.sessions[":id"].messages.$post({ param: { id }, json: { text, requestId } });
      if (!res.ok) throw new Error(await extractError(res, "failed to send"));
      failedSendRef.current = null;
    } catch (err) {
      // Put the message back so a failed send is never lost; keep anything typed since.
      setInput((current) => current || text);
      setAttachments(sentAttachments);
      setActionError(err instanceof Error && err.message ? err.message : "failed to send — check your connection");
    }
  }

  async function stop() {
    if (!sessionId) return;
    setActionError("");
    try {
      const res = await api.sessions[":id"].stop.$post({ param: { id: sessionId } });
      const { stopped } = await res.json();
      if (!stopped) setActionError("Stop failed — no run in progress for this session.");
    } catch {
      setActionError("failed to stop — check your connection");
    }
  }

  async function decide(approved: boolean) {
    if (!sessionId || !pendingApproval) return;
    setActionError("");
    try {
      const res = await api.sessions[":id"].approvals[":callId"].$post({
        param: { id: sessionId, callId: pendingApproval.callId },
        json: { approved },
      });
      if (!res.ok) setActionError(await extractError(res, "failed to record your decision"));
    } catch {
      setActionError("failed to record your decision — check your connection");
    }
  }

  async function openSettingsBeforeFirstMessage() {
    setOpenControlsOnCreate(true);
    try {
      await ensureSessionId();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "failed to start a chat");
    }
  }

  return (
    <PageShell wide fill>
      <div className="flex min-h-0 flex-1 gap-4">
        {/* Persistent sidebar, lg and up. Narrower screens get the toggle panel below. */}
        <aside className="hidden w-64 shrink-0 border-r border-border pr-4 lg:flex lg:flex-col xl:w-72 2xl:w-80">
          <ChatList activeSessionId={sessionId} variant="sidebar" />
        </aside>

        <div {...getRootProps({ className: "relative flex min-w-0 flex-1 flex-col" })}>
          {isDragActive && (
            <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center gap-2 rounded-lg border-2 border-dashed border-primary bg-background/80 text-sm font-medium">
              <Upload className="h-4 w-4" />
              Drop files to attach
            </div>
          )}
          <div className="mb-3 flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
            <div className="flex min-w-0 items-center gap-2">
              {session && <StatusBadge status={session.status} />}
              {sessionId && !connected && (
                <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <WifiOff className="h-3.5 w-3.5" />
                  Reconnecting…
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {sessionId ? (
                <ChatHeaderActions
                  sessionId={sessionId}
                  session={session}
                  available={available}
                  open={openPanels}
                  onToggle={(panel) => setOpenPanels((open) => ({ ...open, [panel]: !open[panel] }))}
                  controlsInitialOpen={openControlsOnCreate}
                  compacting={compacting}
                  onCompactingChange={setCompacting}
                />
              ) : (
                <SimpleTooltip label="Provider, model & browser settings for this chat">
                  <Button size="sm" variant="outline" className="gap-2" onClick={openSettingsBeforeFirstMessage}>
                    <Settings2 className="h-3.5 w-3.5" />
                    Settings
                  </Button>
                </SimpleTooltip>
              )}
            </div>
          </div>

          <div className="shrink-0 lg:hidden">
            <ChatList activeSessionId={sessionId} variant="panel" />
          </div>

          {sessionId && (
            <ChatPanels
              sessionId={sessionId}
              open={openPanels}
              available={available}
              filesRefreshKey={filesRefreshKey}
              eventCount={events.length}
              browserInteractive={session?.status !== "RUNNING"}
              onCloseTerminal={() => setOpenPanels((open) => ({ ...open, terminal: false }))}
            />
          )}

          {/* The only element that scrolls: the composer stays pinned below it. */}
          <div ref={scrollRef} onScroll={onScroll} className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto py-3">
            {bubbles.length === 0 && (
              <div className="flex flex-1 items-center justify-center">
                <p className="text-sm text-muted-foreground">Send a message to start this chat.</p>
              </div>
            )}
            {bubbles.map((b) => (
              <MessageBubble key={b.seq} {...b} sessionId={sessionId ?? ""} />
            ))}
            {session?.status === "RUNNING" && <StatusLine events={events} running />}
          </div>

          {/* Approvals, attachments and the composer stay visible without scrolling the conversation. */}
          <div className={cn("shrink-0", pendingApproval ? "pt-1" : "border-t border-border pt-3")}>
            {pendingApproval && sessionId && <ApprovalCard approval={pendingApproval} sessionId={sessionId} onDecide={decide} />}

            {attachments.length > 0 && (
              <div className="mb-2 flex flex-wrap gap-2">
                {attachments.map((a) => (
                  <RemovableChip key={a.id} label={a.filename} onRemove={() => removeAttachment(a.id)} />
                ))}
              </div>
            )}
            {session?.status === "ERROR" && !pendingApproval && (
              <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
                <span className="text-muted-foreground">This run stopped. Resume continues from the conversation so far.</span>
                <Button size="sm" variant="outline" className="gap-2" onClick={resume}>
                  <Play className="h-3.5 w-3.5" />
                  Resume
                </Button>
              </div>
            )}
            <Notice className="mb-2 text-sm">{attachError}</Notice>
            <Notice className="mb-2 text-sm">{actionError}</Notice>

            <Composer
              inputRef={inputRef}
              value={input}
              onChange={setInput}
              onSend={send}
              onStop={stop}
              onAttach={attach}
              onPaste={onPaste}
              disabled={inputDisabled}
              running={session?.status === "RUNNING"}
              placeholder={
                pendingApproval ? "Resolve the pending approval first…" : compacting ? "Compacting history…" : `Message ${APP_NAME}…`
              }
              sessionId={sessionId}
              sessionStatus={session?.status}
            />
          </div>
        </div>
      </div>
    </PageShell>
  );
}
