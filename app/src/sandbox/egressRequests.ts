// A session's blocked-host requests and the user's answers, kept in its event log (egress.denied / egress.decided).
import { db } from "../db/client.ts";
import { appendEvent } from "../db/events.ts";
import { getSession } from "../db/sessions.ts";
import { updateConfigOverride } from "../config/load.ts";
import { notify } from "../notifications/notify.ts";
import { currentAllowlist, normalizeHost } from "./egressPolicy.ts";

type Decision = "once" | "always" | "reject";

interface LastEvent {
  seq: number;
  type: "egress.denied" | "egress.decided";
  decision: Decision | null;
}

// The newest request or answer for this host in this session.
function lastEvent(sessionId: string, host: string): LastEvent | null {
  return db
    .query<LastEvent, [string, string]>(
      `SELECT seq, type, json_extract(payload, '$.decision') AS decision FROM events
       WHERE session_id = ? AND type IN ('egress.denied', 'egress.decided') AND json_extract(payload, '$.host') = ?
       ORDER BY seq DESC LIMIT 1`
    )
    .get(sessionId, host);
}

// An "allow once" or a reject lasts until a run of the chat ends, so neither needs revoking. A run ends when
// the session goes idle, finishes or fails; pausing for an approval does not end it.
function runStillOpen(sessionId: string, answeredAtSeq: number): boolean {
  return !db
    .query(
      `SELECT 1 FROM events WHERE session_id = ? AND seq > ? AND type = 'session.status_changed'
       AND json_extract(payload, '$.to') IN ('IDLE', 'FINISHED', 'ERROR') LIMIT 1`
    )
    .get(sessionId, answeredAtSeq);
}

export function sessionAllows(sessionId: string, host: string): boolean {
  const last = lastEvent(sessionId, host);
  return last?.decision === "once" && runStillOpen(sessionId, last.seq);
}

// Raises a request unless one is already open or the user rejected this host during the current run. A lapsed
// "once" or reject, or an "always" later removed from the allowlist, raises a fresh one, so the agent can ask again.
// Returns whether the user has declined it in this run, which the 403 tells the command.
export function requestEgress(sessionId: string, host: string, port: number): "asked" | "declined" {
  const last = lastEvent(sessionId, host);
  if (last?.decision === "reject" && runStillOpen(sessionId, last.seq)) return "declined";
  if (!getSession(sessionId) || last?.type === "egress.denied") return "asked";
  appendEvent(sessionId, { type: "egress.denied", host, port });
  void notify({ title: "Approval needed", message: `A sandbox command needs network access to ${host}.`, sessionId });
  return "asked";
}

export type DecideResult = "ok" | "no-request" | "already-decided";

export async function decideEgress(sessionId: string, rawHost: string, decision: Decision): Promise<DecideResult> {
  const host = normalizeHost(rawHost);
  const last = lastEvent(sessionId, host);
  if (!last) return "no-request";
  if (last.type === "egress.decided") return "already-decided";
  // The allowlist first: if it fails the request stays open and can be answered again.
  if (decision === "always") {
    const list = await currentAllowlist();
    if (!list.includes(host)) await updateConfigOverride({ sandbox: { egress_allowlist: [...list, host] } });
  }
  appendEvent(sessionId, { type: "egress.decided", host, decision });
  return "ok";
}
