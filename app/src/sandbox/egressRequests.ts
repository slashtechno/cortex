// A session's blocked-host requests and the user's answers, kept in its event log (egress.denied / egress.decided).
import { db } from "../db/client.ts";
import { appendEvent } from "../db/events.ts";
import { getSession } from "../db/sessions.ts";
import { updateConfigOverride } from "../config/load.ts";
import { notify } from "../notifications/notify.ts";
import { currentAllowlist, normalizeHost } from "./egressPolicy.ts";

type Decision = "session" | "always" | "reject";

const hasEvent = (sessionId: string, type: string, host: string, extra = "") =>
  !!db
    .query(`SELECT 1 FROM events WHERE session_id = ? AND type = ? AND json_extract(payload, '$.host') = ? ${extra} LIMIT 1`)
    .get(sessionId, type, host);

// True when the user allowed this exact host for this session.
export const sessionAllows = (sessionId: string, host: string) =>
  hasEvent(sessionId, "egress.decided", host, "AND json_extract(payload, '$.decision') = 'session'");

// Raises one request per session and host; later denials of the same host add nothing.
export function requestEgress(sessionId: string, host: string, port: number): void {
  if (!getSession(sessionId) || hasEvent(sessionId, "egress.denied", host)) return;
  appendEvent(sessionId, { type: "egress.denied", host, port });
  void notify({ title: "Approval needed", message: `A sandbox command needs network access to ${host}.`, sessionId });
}

export type DecideResult = "ok" | "no-request" | "already-decided";

export async function decideEgress(sessionId: string, rawHost: string, decision: Decision): Promise<DecideResult> {
  const host = normalizeHost(rawHost);
  if (!hasEvent(sessionId, "egress.denied", host)) return "no-request";
  if (hasEvent(sessionId, "egress.decided", host)) return "already-decided";
  // The allowlist first: if it fails the request stays open and can be answered again.
  if (decision === "always") {
    const list = await currentAllowlist();
    if (!list.includes(host)) await updateConfigOverride({ sandbox: { egress_allowlist: [...list, host] } });
  }
  appendEvent(sessionId, { type: "egress.decided", host, decision });
  return "ok";
}

