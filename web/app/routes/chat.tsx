import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { api } from "../lib/api.ts";
import { useSessionEvents } from "../lib/useSessionEvents.ts";
import { PageShell } from "../components/PageShell.tsx";
import { StatusBadge } from "../components/StatusBadge.tsx";
import { MessageBubble, type Bubble, type BubbleAttachment } from "../components/MessageBubble.tsx";
import { ChatList } from "../components/ChatList.tsx";
import { Button } from "../components/ui/button.tsx";
import { Input } from "../components/ui/input.tsx";
import { Card, CardContent } from "../components/ui/card.tsx";
import { Paperclip } from "lucide-react";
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
  const [model, setModel] = useState(session.model);
  const [saved, setSaved] = useState(true);
  const [error, setError] = useState("");
  const editable = session.status === "IDLE" || session.status === "FINISHED";

  useEffect(() => {
    api.providers.$get().then(async (r) => setProviders((await r.json()).providers));
  }, []);

  // Best-effort — see settings.ts's GET /providers/:id/models. Empty means
  // this provider doesn't expose /v1/models; the picker below falls back to
  // free-text entry rather than an empty, unusable dropdown.
  useEffect(() => {
    setModels([]);
    api.providers[":id"].models.$get({ param: { id: session.provider } }).then(async (r) => {
      if (r.ok) setModels((await r.json()).models);
    });
  }, [session.provider]);

  useEffect(() => {
    setModel(session.model);
    setSaved(true);
  }, [session.model]);

  async function changeMode(next: string) {
    setError("");
    const res = await api.sessions[":id"].settings.$patch({
      param: { id: sessionId },
      json: { mode: next as "basic" | "ask" | "dangerous" },
    });
    if (!res.ok) setError((await res.json()).error ?? "failed to change mode");
  }

  async function changeProvider(next: string) {
    setError("");
    const res = await api.sessions[":id"].settings.$patch({ param: { id: sessionId }, json: { provider: next } });
    if (!res.ok) setError((await res.json()).error ?? "failed to change provider");
  }

  async function saveModel(next: string) {
    if (!next.trim()) return;
    setError("");
    const res = await api.sessions[":id"].settings.$patch({ param: { id: sessionId }, json: { model: next.trim() } });
    if (res.ok) setSaved(true);
    else setError((await res.json()).error ?? "failed to change model");
  }

  async function toggleRealBrowser() {
    setError("");
    const res = await api.sessions[":id"]["real-browser"].$patch({
      param: { id: sessionId },
      json: { enabled: !session.realBrowserEnabled },
    });
    if (!res.ok) setError((await res.json()).error ?? "failed to toggle real-browser mode");
  }

  const currentModelOption = models.find((m) => m.id === model);

  return (
    <div className="mb-3 flex flex-wrap items-center gap-2 text-xs">
      <div className="flex gap-1" title={editable ? "" : "Only changeable while idle or finished"}>
        {MODES.map((m) => (
          <button
            key={m.id}
            disabled={!editable}
            onClick={() => changeMode(m.id)}
            title={m.hint}
            className={cn(
              "rounded-md border px-2 py-1",
              session.mode === m.id ? "border-primary bg-primary/15 text-foreground" : "border-border text-muted-foreground",
              editable ? "hover:bg-muted" : "opacity-60"
            )}
          >
            {m.label}
          </button>
        ))}
      </div>
      <select
        value={session.provider}
        disabled={!editable}
        onChange={(e) => changeProvider(e.target.value)}
        className="rounded-md border border-border bg-transparent px-2 py-1 disabled:opacity-60"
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
          className="rounded-md border border-border bg-transparent px-2 py-1 disabled:opacity-60"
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
          className="w-40 rounded-md border border-border bg-transparent px-2 py-1 disabled:opacity-60"
        />
      )}
      {currentModelOption?.contextLength && (
        <span className="text-muted-foreground" title="Detected context window">
          {Math.round(currentModelOption.contextLength / 1000)}k ctx
        </span>
      )}

      <button
        onClick={toggleRealBrowser}
        title="Real-browser mode: attaches to your own logged-in browser via CDP instead of running the agent's tools without one. Always risk-checked."
        className={cn(
          "rounded-md border px-2 py-1",
          session.realBrowserEnabled
            ? "border-primary bg-primary/15 text-foreground"
            : "border-border text-muted-foreground hover:bg-muted"
        )}
      >
        real browser: {session.realBrowserEnabled ? "on" : "off"}
      </button>

      {error && <span className="text-destructive">{error}</span>}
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
  const { session, events } = useSessionEvents(sessionId);

  useEffect(() => {
    if (sessionId) return;
    api.sessions.$post({ json: {} }).then(async (res) => {
      const created = await res.json();
      setSearchParams({ session: created.id }, { replace: true });
    });
  }, [sessionId]);

  const bubbles = useMemo(() => {
    const out: Bubble[] = [];
    let pendingDelta = "";
    for (const event of events) {
      const p = event.payload;
      if (p.type === "user.message") {
        if (pendingDelta) {
          out.push({ role: "assistant", text: pendingDelta, streaming: true });
          pendingDelta = "";
        }
        out.push({ role: "user", text: p.text as string, attachments: p.attachments as BubbleAttachment[] | undefined });
      } else if (p.type === "assistant.delta") {
        pendingDelta += p.text as string;
      } else if (p.type === "assistant.message") {
        out.push({ role: "assistant", text: p.text as string });
        pendingDelta = "";
      }
    }
    if (pendingDelta) out.push({ role: "assistant", text: pendingDelta, streaming: true });
    return out;
  }, [events]);

  const pendingApproval = useMemo(() => {
    if (session?.status !== "WAITING_FOR_CONFIRMATION") return null;
    return [...events].reverse().find((e) => e.payload.type === "approval.requested")?.payload;
  }, [events, session?.status]);

  async function send() {
    if (!sessionId || (!input.trim() && pendingAttachments.length === 0)) return;
    const text = input;
    setInput("");
    setPendingAttachments([]); // server pops its own pending list on send
    await api.sessions[":id"].messages.$post({ param: { id: sessionId }, json: { text } });
  }

  async function attach(file: File) {
    if (!sessionId) return;
    setAttachError("");
    const form = new FormData();
    form.append("file", file);
    const res = await fetch(`${API_URL}/api/sessions/${sessionId}/upload`, {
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

  return (
    <PageShell>
      <div className="mb-4 flex items-center justify-between">
        <h1 className="text-xl font-semibold">Cortex</h1>
        {session && <StatusBadge status={session.status} />}
      </div>

      {sessionId && session && <ChatControls sessionId={sessionId} session={session} />}

      <ChatList activeSessionId={sessionId} />

      <div className="mb-4 flex flex-col gap-2">
        {bubbles.map((b, i) => (
          <MessageBubble key={i} {...b} />
        ))}
      </div>

      {pendingApproval && (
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
              <button onClick={() => removeAttachment(a.id)} className="text-muted-foreground hover:text-foreground">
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
          disabled={!!pendingApproval || !sessionId}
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
    </PageShell>
  );
}
