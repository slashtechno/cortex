import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { api } from "../lib/api.ts";
import { useSessionEvents } from "../lib/useSessionEvents.ts";
import { PageShell } from "../components/PageShell.tsx";
import { StatusBadge } from "../components/StatusBadge.tsx";
import { MessageBubble, type BubbleAttachment } from "../components/MessageBubble.tsx";
import { reduceEvents } from "../lib/chatReducer/index.ts";
import { ChatList } from "../components/ChatList.tsx";
import { BrowserTakeoverPanel } from "../components/BrowserTakeoverPanel.tsx";
import { FilesPanel } from "../components/FilesPanel.tsx";
import { TerminalPanel } from "../components/TerminalPanel.tsx";
import { ProcessesPanel } from "../components/ProcessesPanel.tsx";
import { ChatControls } from "../components/ChatControls.tsx";
import { StatusLine } from "../components/StatusLine.tsx";
import { Composer } from "../components/Composer.tsx";
import { ApprovalCard } from "../components/ApprovalCard.tsx";
import { Button } from "../components/ui/button.tsx";
import { SimpleTooltip } from "../components/ui/tooltip.tsx";
import { Settings2, Eye, FolderOpen, Square, SquareTerminal, X, WifiOff } from "lucide-react";
import { cn } from "../lib/cn.ts";

const API_URL = import.meta.env.VITE_API_URL ?? "";

interface PendingAttachment extends BubbleAttachment {
  id: string;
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
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [showBrowserPanel, setShowBrowserPanel] = useState(false);
  const [showFilesPanel, setShowFilesPanel] = useState(false);
  const [showTerminalPanel, setShowTerminalPanel] = useState(false);
  const [showProcessesPanel, setShowProcessesPanel] = useState(false);
  // Set right before the pre-session "Settings" button creates a session
  // purely so ChatControls has something to open — see ensureSessionId.
  const [openControlsOnCreate, setOpenControlsOnCreate] = useState(false);
  // Lifted out of ChatControls so the composer can also see it — new messages
  // are blocked while a compact request is in flight.
  const [compacting, setCompacting] = useState(false);
  // Bumped after an edit/retry POST resolves, to force a full snapshot re-fetch — useSessionEvents
  // is dedup-only and never shrinks its event list on its own.
  const [resetKey, setResetKey] = useState(0);
  // Belt-and-suspenders client-side guard against a fast double-click firing two edit/retry
  // requests before the first one's response lands — the real fix is server-side (startRun.ts's
  // isRunning check), this just avoids a wasted, silently-dropped second request.
  const mutationInFlightRef = useRef(false);
  const { session, events, connected } = useSessionEvents(sessionId, resetKey);
  // Matches routes/chat.ts's /retry guard exactly (blocks only RUNNING and
  // WAITING_FOR_CONFIRMATION) — deliberately NOT the narrower IDLE/FINISHED gate ChatControls
  // uses for settings, since recovering from ERROR is the primary reason this exists.
  const canEditOrRetry = !!session && session.status !== "RUNNING" && session.status !== "WAITING_FOR_CONFIRMATION";

  // Only offer the live-view toggle once this session has actually driven a browser.
  const hasUsedBrowser = useMemo(
    () => events.some((e) => e.payload.type === "tool.call" && (e.payload.toolName as string)?.startsWith("browser_")),
    [events]
  );

  // Same "only offer the toggle once it's relevant" reasoning as hasUsedBrowser above.
  const hasSpawnedProcess = useMemo(() => events.some((e) => e.payload.type === "process.spawned"), [events]);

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

  const { bubbles, filesRefreshKey } = useMemo(
    () => reduceEvents(events, { canEditOrRetry, editMessage, retryFrom }),
    [events, canEditOrRetry, sessionId]
  );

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
      json: { approved },
    });
  }

  const hasPendingApprovalCard = !!pendingApproval;

  return (
    <PageShell wide fill>
      <div className="flex min-h-0 flex-1 gap-4">
        {/* Persistent sidebar, lg:+ only — mobile gets the toggle-panel below (ChatList's "panel" variant). */}
        <aside className="hidden w-64 shrink-0 border-r border-border pr-4 lg:flex lg:flex-col xl:w-72 2xl:w-80">
          <ChatList activeSessionId={sessionId} variant="sidebar" />
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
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
              {sessionId && hasUsedBrowser && !(pendingApproval?.toolName === "browser_request_takeover") && (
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
              {sessionId && (
                <Button size="sm" variant="outline" onClick={() => setShowTerminalPanel((v) => !v)} className="gap-2">
                  <SquareTerminal className="h-3.5 w-3.5" />
                  {showTerminalPanel ? "Hide terminal" : "Terminal"}
                </Button>
              )}
              {sessionId && hasSpawnedProcess && (
                <Button size="sm" variant="outline" onClick={() => setShowProcessesPanel((v) => !v)} className="gap-2">
                  <Square className="h-3.5 w-3.5" />
                  {showProcessesPanel ? "Hide processes" : "Processes"}
                </Button>
              )}
              {sessionId && session && (
                <ChatControls
                  sessionId={sessionId}
                  session={session}
                  initialOpen={openControlsOnCreate}
                  compacting={compacting}
                  onCompactingChange={setCompacting}
                />
              )}
              {!sessionId && (
                <SimpleTooltip label="Mode, provider, model & browser settings for this chat">
                  <Button
                    size="sm"
                    variant="outline"
                    className="gap-2"
                    onClick={async () => {
                      setOpenControlsOnCreate(true);
                      await ensureSessionId();
                    }}
                  >
                    <Settings2 className="h-3.5 w-3.5" />
                    Settings
                  </Button>
                </SimpleTooltip>
              )}
            </div>
          </div>

          {/* Mobile chat switcher — the sidebar above is lg:+ only. */}
          <div className="shrink-0 lg:hidden">
            <ChatList activeSessionId={sessionId} variant="panel" />
          </div>

          {showBrowserPanel && sessionId && hasUsedBrowser && !(pendingApproval?.toolName === "browser_request_takeover") && (
            <div className="mb-3 shrink-0">
              <BrowserTakeoverPanel sessionId={sessionId} interactive={session?.status !== "RUNNING"} />
            </div>
          )}

          {showFilesPanel && sessionId && (
            <div className="mb-3 shrink-0 rounded-lg border border-border">
              <FilesPanel sessionId={sessionId} refreshKey={filesRefreshKey} />
            </div>
          )}

          {showTerminalPanel && sessionId && (
            <div className="mb-3 shrink-0">
              <TerminalPanel sessionId={sessionId} onClose={() => setShowTerminalPanel(false)} />
            </div>
          )}

          {showProcessesPanel && sessionId && (
            <div className="mb-3 shrink-0 rounded-lg border border-border">
              <ProcessesPanel sessionId={sessionId} refreshKey={events.length} />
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
            {session?.status === "RUNNING" && <StatusLine events={events} running />}
          </div>

          {/* Everything below here is pinned — approvals, attachments and
              the composer stay visible without scrolling the conversation. */}
          <div className={cn("shrink-0", hasPendingApprovalCard ? "pt-1" : "border-t border-border pt-3")}>
            {pendingApproval && sessionId && (
              <ApprovalCard approval={pendingApproval} sessionId={sessionId} onDecide={decide} />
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
                      <X className="size-3.5" />
                    </button>
                  </span>
                ))}
              </div>
            )}
            {attachError && <p className="mb-2 text-sm text-destructive">{attachError}</p>}
            {retryError && <p className="mb-2 text-sm text-destructive">{retryError}</p>}

            <Composer
              inputRef={inputRef}
              value={input}
              onChange={setInput}
              onSend={send}
              onStop={stop}
              onAttach={attach}
              disabled={!!pendingApproval || compacting}
              running={session?.status === "RUNNING"}
              placeholder={
                pendingApproval
                  ? "Resolve the pending approval first…"
                  : compacting
                    ? "Compacting history…"
                    : "Message cortex…"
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
