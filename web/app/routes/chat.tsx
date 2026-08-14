import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { api } from "../lib/api.ts";
import { useSessionEvents } from "../lib/useSessionEvents.ts";
import { PageShell } from "../components/PageShell.tsx";
import { StatusBadge } from "../components/StatusBadge.tsx";
import { MessageBubble, type Bubble, type BubbleAttachment, type ArtifactBubble } from "../components/MessageBubble.tsx";
import { ChatList } from "../components/ChatList.tsx";
import { BrowserTakeoverPanel } from "../components/BrowserTakeoverPanel.tsx";
import { FilesPanel } from "../components/FilesPanel.tsx";
import { Button } from "../components/ui/button.tsx";
import { Input } from "../components/ui/input.tsx";
import { Card, CardContent } from "../components/ui/card.tsx";
import { Paperclip, Settings2, Eye, FolderOpen } from "lucide-react";
import { cn } from "../lib/cn.ts";

const API_URL = import.meta.env.VITE_API_URL ?? "";

const MODES = [
  { id: "basic", label: "basic", hint: "safe tools only" },
  { id: "ask", label: "ask", hint: "per-capability approval" },
  { id: "dangerous", label: "dangerous", hint: "full trust, no per-call friction" },
] as const;

interface PendingAttachment extends BubbleAttachment {
  id: string;
}

// Mode/provider/model for THIS session, right where the conversation is —
// the only other place to change them (Settings) requires navigating away
// with no indication from chat that they're even changeable there.
// Editable only while IDLE/FINISHED, matching db/sessions.ts's
// updateSessionSettings restriction (mid-run changes would desync the model
// call from the permission checks already in flight for it).
interface ModelOption {
  id: string;
  vision: boolean | null;
  contextLength: number | null;
}

function ChatControls({
  sessionId,
  session,
}: {
  sessionId: string;
  session: { status: string; mode: string; provider: string; model: string; realBrowserEnabled: boolean };
}) {
  const [providers, setProviders] = useState<{ id: string; label?: string }[]>([]);
  const [models, setModels] = useState<ModelOption[]>([]);
  // Collapsed by default — mode/provider/model/real-browser are set once per
  // session, not touched per message, so they don't deserve permanent
  // on-screen real estate. A compact summary stays visible (see the trigger
  // button below); the full controls only appear in the popover.
  const [open, setOpen] = useState(false);
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(e: PointerEvent) {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  // mode/provider/model/realBrowserEnabled are tracked LOCALLY, not read
  // straight from the `session` prop — db/sessions.ts's updateSessionSettings,
  // setRealBrowserEnabled, and setHeartbeat all write the DB row directly
  // with no event appended, so useSessionEvents' SSE stream (which only
  // learns about session.status_changed) never picks up the change. Without
  // this, every one of these controls would need a hard reload to reflect
  // its own edit — caught via real browser testing on the real-browser
  // toggle specifically, but it applies to mode/provider/model too. Synced
  // from the prop only on session switch/reload (keyed on sessionId, not on
  // `session` itself — that object gets a new reference on every unrelated
  // status change too).
  const [mode, setMode] = useState(session.mode);
  const [provider, setProvider] = useState(session.provider);
  const [model, setModel] = useState(session.model);
  const [realBrowserEnabled, setRealBrowserEnabledState] = useState(session.realBrowserEnabled);
  const [saved, setSaved] = useState(true);
  const [error, setError] = useState("");
  const editable = session.status === "IDLE" || session.status === "FINISHED";

  useEffect(() => {
    setMode(session.mode);
    setProvider(session.provider);
    setModel(session.model);
    setRealBrowserEnabledState(session.realBrowserEnabled);
    setSaved(true);
  }, [sessionId]);

  useEffect(() => {
    api.providers.$get().then(async (r) => setProviders((await r.json()).providers));
  }, []);

  // Best-effort — see settings.ts's GET /providers/:id/models. Empty means
  // this provider doesn't expose /v1/models; the picker below falls back to
  // free-text entry rather than an empty, unusable dropdown.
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
    if (res.ok) setMode((await res.json()).mode);
    else setError((await res.json()).error ?? "failed to change mode");
  }

  async function changeProvider(next: string) {
    setError("");
    const res = await api.sessions[":id"].settings.$patch({ param: { id: sessionId }, json: { provider: next } });
    if (res.ok) setProvider((await res.json()).provider);
    else setError((await res.json()).error ?? "failed to change provider");
  }

  async function saveModel(next: string) {
    if (!next.trim()) return;
    setError("");
    const res = await api.sessions[":id"].settings.$patch({ param: { id: sessionId }, json: { model: next.trim() } });
    if (res.ok) {
      setModel((await res.json()).model);
      setSaved(true);
    } else setError((await res.json()).error ?? "failed to change model");
  }

  async function toggleRealBrowser() {
    setError("");
    const res = await api.sessions[":id"]["real-browser"].$patch({
      param: { id: sessionId },
      json: { enabled: !realBrowserEnabled },
    });
    if (res.ok) setRealBrowserEnabledState((await res.json()).realBrowserEnabled);
    else setError((await res.json()).error ?? "failed to toggle real-browser mode");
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

            {error && <span className="text-destructive">{error}</span>}
          </div>
        </Card>
      )}
    </div>
  );
}

export default function Chat() {
  // Session id lives in the URL (?session=...) — a reload must reattach to
  // the SAME session and render the identical state via useSessionEvents'
  // reconcile, not spin up a fresh one. A chat app that loses its session on
  // reload defeats the entire point of this rewrite.
  const [searchParams, setSearchParams] = useSearchParams();
  const sessionId = searchParams.get("session");
  const [input, setInput] = useState("");
  const [pendingAttachments, setPendingAttachments] = useState<PendingAttachment[]>([]);
  const [attachError, setAttachError] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [showBrowserPanel, setShowBrowserPanel] = useState(false);
  const [showFilesPanel, setShowFilesPanel] = useState(false);
  const { session, events } = useSessionEvents(sessionId);

  // Only offer the live-view toggle once this session has actually driven a
  // browser — otherwise it's a button that opens onto nothing (agent-browser
  // has never launched, so there'd be no page to show).
  const hasUsedBrowser = useMemo(
    () => events.some((e) => e.payload.type === "tool.call" && (e.payload.toolName as string)?.startsWith("browser_")),
    [events]
  );

  // No eager session creation on mount — a bare `/` visit used to POST a
  // new session immediately, so every reload of `/` (not just every
  // deliberate "New chat") minted another empty, permanent row. A session
  // is now only created lazily, the moment there's an actual reason for one
  // (sending a message or attaching a file) — see ensureSessionId() below.
  async function ensureSessionId(): Promise<string> {
    if (sessionId) return sessionId;
    const res = await api.sessions.$post({ json: {} });
    const created = await res.json();
    setSearchParams({ session: created.id }, { replace: true });
    return created.id;
  }

  const bubbles = useMemo(() => {
    const out: Bubble[] = [];
    const toolIndexByCallId = new Map<string, number>();
    let pendingDelta = "";
    const flushDelta = () => {
      if (!pendingDelta) return;
      out.push({ role: "assistant", text: pendingDelta, streaming: true });
      pendingDelta = "";
    };
    for (const event of events) {
      const p = event.payload;
      if (p.type === "user.message") {
        flushDelta();
        out.push({ role: "user", text: p.text as string, attachments: p.attachments as BubbleAttachment[] | undefined });
      } else if (p.type === "assistant.delta") {
        pendingDelta += p.text as string;
      } else if (p.type === "assistant.message") {
        pendingDelta = "";
        out.push({ role: "assistant", text: p.text as string });
      } else if (p.type === "tool.call") {
        flushDelta();
        toolIndexByCallId.set(p.callId as string, out.length);
        out.push({ role: "tool", callId: p.callId as string, toolName: p.toolName as string, args: p.args, status: "running" });
      } else if (p.type === "tool.result") {
        const idx = toolIndexByCallId.get(p.callId as string);
        if (idx !== undefined) {
          const existing = out[idx] as Extract<Bubble, { role: "tool" }>;
          out[idx] = { ...existing, result: p.result, isError: p.isError as boolean, status: "done" };
        }
      } else if (p.type === "artifact") {
        flushDelta();
        out.push({
          role: "artifact",
          kind: p.kind as ArtifactBubble["kind"],
          title: p.title as string | undefined,
          content: p.content as string | undefined,
          path: p.path as string | undefined,
        });
      }
    }
    flushDelta();
    return out;
  }, [events]);

  const pendingApproval = useMemo(() => {
    if (session?.status !== "WAITING_FOR_CONFIRMATION") return null;
    return [...events].reverse().find((e) => e.payload.type === "approval.requested")?.payload;
  }, [events, session?.status]);

  // Auto-scroll: land on the latest message immediately when a chat is
  // opened/switched (nobody wants to land mid-history on an old chat and
  // have to hunt for the bottom), then keep following new messages/deltas
  // as they stream in — but only while the user hasn't scrolled up to read
  // earlier history, so a long streaming reply doesn't yank them back down.
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);
  // A programmatic `scrollTop = scrollHeight` assignment below still fires a
  // native "scroll" event, same as a real user gesture — without this flag,
  // handleScroll reads that event and can measure a stale scrollHeight (the
  // DOM hasn't grown from the NEXT streamed-in bubble yet), computes a gap
  // > 96px, and permanently flips stickToBottomRef false, silently breaking
  // auto-scroll for the rest of the session. Set right before we scroll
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
    await api.sessions[":id"].stop.$post({ param: { id: sessionId } });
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
        {/* Persistent sidebar — switching chats no longer means scrolling
            past a list stacked above the conversation. Stretches to the
            full height of the row via flex, so it (and the message list
            next to it) fill exactly the space below Nav — no page-level
            scrollbar, just this column's own. Only shown once there's
            actually room for a permanent column; mobile gets the original
            toggle-panel below instead (see ChatList's "panel" variant). */}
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
              {sessionId && session && <ChatControls sessionId={sessionId} session={session} />}
            </div>
          </div>

          {/* Mobile chat switcher — the sidebar above is lg:+ only, so
              narrow viewports get the collapsible panel instead. */}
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
              <FilesPanel sessionId={sessionId} refreshKey={events.length} />
            </div>
          )}

          {/* The only element that scrolls — messages fill all remaining
              height, composer stays pinned below it. See the auto-scroll
              effects above: lands on the latest message on open/switch,
              then keeps following new content unless the user has
              scrolled up. */}
          <div ref={scrollRef} onScroll={handleScroll} className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto py-3">
            {bubbles.length === 0 && (
              <div className="flex flex-1 items-center justify-center">
                <p className="text-sm text-muted-foreground">Send a message to start this chat.</p>
              </div>
            )}
            {bubbles.map((b, i) => (
              <MessageBubble key={i} {...b} sessionId={sessionId ?? ""} />
            ))}
          </div>

          {/* Everything below here is pinned — approvals, attachments and
              the composer stay visible without scrolling the conversation. */}
          <div className={cn("shrink-0", hasPendingApprovalCard ? "pt-1" : "border-t border-border pt-3")}>
            {pendingApproval && pendingApproval.capability === "browser_takeover" && (
              <Card className="mb-3 border-amber-300 bg-amber-50">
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
              <Card className="mb-3 border-amber-300 bg-amber-50">
                <CardContent className="flex items-center justify-between pt-4">
                  <span className="text-sm">
                    Approve <strong>{pendingApproval.toolName as string}</strong>?
                  </span>
                  <div className="flex gap-2">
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

            <div className="flex gap-2">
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
              <Input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && send()}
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
