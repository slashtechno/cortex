import { useState } from "react";
import type { EgressBubbleData } from "../../lib/chatReducer/bubbles.ts";
import { api, extractError } from "../../lib/api.ts";
import { Button } from "../ui/button.tsx";
import { WarningBanner } from "../WarningBanner.tsx";

const ANSWERED = {
  once: "Allowed once, until this chat's current or next run ends.",
  always: "Added to the sandbox allowlist.",
  reject: "Not allowed for now; the agent can ask again in a later run.",
} as const;

type Decision = keyof typeof ANSWERED;

// A sandbox command was blocked from a host off the allowlist. The answer comes back as an egress.decided
// event, which is what turns the buttons into the one-line result.
export function EgressBubble({ host, decision, sessionId }: EgressBubbleData & { sessionId: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function answer(next: Decision) {
    setBusy(true);
    setError("");
    try {
      const res = await api.sessions[":id"].egress.$post({ param: { id: sessionId }, json: { host, decision: next } });
      if (!res.ok) setError(await extractError(res, "Couldn't record the answer."));
    } catch {
      setError("Couldn't record the answer — check your connection.");
    }
    setBusy(false);
  }

  return (
    <WarningBanner variant="card" className="flex w-full flex-col gap-2 self-stretch p-3">
      <div className="text-sm">
        A command in the sandbox tried to reach <strong className="font-mono">{host}</strong>, which is not on the
        allowlist.
      </div>
      {decision ? (
        <div className="text-xs text-muted-foreground">{ANSWERED[decision]}</div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={busy} onClick={() => answer("once")}>
            Allow once
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => answer("always")}>
            Always allow
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => answer("reject")}>
            Reject
          </Button>
        </div>
      )}
      {error && <div className="text-xs text-destructive">{error}</div>}
    </WarningBanner>
  );
}
