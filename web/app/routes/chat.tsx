import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { api } from "../lib/api.ts";
import { useSessionEvents } from "../lib/useSessionEvents.ts";
import { PageShell } from "../components/PageShell.tsx";
import { StatusBadge } from "../components/StatusBadge.tsx";
import { MessageBubble, type Bubble } from "../components/MessageBubble.tsx";
import { ChatList } from "../components/ChatList.tsx";
import { Button } from "../components/ui/button.tsx";
import { Input } from "../components/ui/input.tsx";
import { Card, CardContent } from "../components/ui/card.tsx";

export default function Chat() {
  // Session id lives in the URL (?session=...) — a reload must reattach to
  // the SAME session and render the identical state via useSessionEvents'
  // reconcile, not spin up a fresh one. A chat app that loses its session on
  // reload defeats the entire point of this rewrite.
  const [searchParams, setSearchParams] = useSearchParams();
  const sessionId = searchParams.get("session");
  const [input, setInput] = useState("");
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
        out.push({ role: "user", text: p.text as string });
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
    if (!sessionId || !input.trim()) return;
    const text = input;
    setInput("");
    await api.sessions[":id"].messages.$post({ param: { id: sessionId }, json: { text } });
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

      <div className="flex gap-2">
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
