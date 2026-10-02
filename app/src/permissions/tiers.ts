// Three-tier trust model.
//
// 1. sandboxed — effects stay inside the session's own disposable sandbox (or app-local,
//    session-scoped storage). Never gated, regardless of session or history.
// 2. vault — a skill declaring REQUIRES.secrets. Gated once at skill-approval time
//    (skills.dir_hash, see skills/approve.ts), never per call — not represented here at all,
//    since by the time a vault-touching tool call reaches this file the skill is already
//    approved and getSecret() enforces the declare-to-fetch rule on its own.
// 3. egress — crosses the sandbox's network boundary with a real-world effect. Classified on
//    destination+payload before every call, regardless of which tool or session triggered it.
//    Two distinct code paths feed the SAME check here: a raw curl inside a tier-1 sandbox exec
//    (via the egress proxy, see sandbox/egressProxy.ts) and a pre-approved skill's own send (via
//    this function directly, since skills run in `app` and never touch the sandbox proxy).
import { classify } from "../classifier/classify.ts";
import type { PermissionCheck } from "../run/toolDef.ts";

const PAYLOAD_HEAD_CHARS = 1500;
const PAYLOAD_TAIL_CHARS = 500;

// Keeps the head and tail of an oversized payload, so padding at the front cannot hide the end.
function clipPayload(payload: string): string {
  if (payload.length <= PAYLOAD_HEAD_CHARS + PAYLOAD_TAIL_CHARS) return payload;
  const omitted = payload.length - PAYLOAD_HEAD_CHARS - PAYLOAD_TAIL_CHARS;
  return `${payload.slice(0, PAYLOAD_HEAD_CHARS)}\n[... ${omitted} chars omitted ...]\n${payload.slice(-PAYLOAD_TAIL_CHARS)}`;
}

// The one egress check, shared by checkPermission (a tool's own send), the sandbox egress proxy
// (a raw shell request to a non-allowlisted host) and http_request's redirect hops.
// `destination` is where the traffic goes; `payload` is what it carries.
export async function classifyEgress(
  destination: string,
  payload: string
): Promise<{ flagged: boolean; reason: string }> {
  return classify(destination, clipPayload(payload));
}

// Best-effort "where is this going" from a tool call's args; falls back to the tool name so the
// classifier never receives an empty destination.
function describeDestination(toolName: string, args: unknown): string {
  if (args && typeof args === "object") {
    const a = args as Record<string, unknown>;
    for (const key of ["url", "to", "recipient", "destination", "host", "channel"]) {
      if (typeof a[key] === "string") return a[key] as string;
    }
  }
  return toolName;
}

export const checkPermission: PermissionCheck = async (sessionId, call) => {
  // A CAPTCHA/2FA/login wall needs an actual human action, not a trust decision.
  if (call.alwaysRequiresHuman) {
    return { allowed: false, reason: "This action needs a human to complete it directly." };
  }

  if (call.trust === "sandboxed") return { allowed: true };

  // egress: classified on this call's own destination and payload every time; approving one send
  // says nothing about the next one's content.
  const result = await classifyEgress(describeDestination(call.toolName, call.args), JSON.stringify(call.args ?? {}));
  return { allowed: !result.flagged, reason: result.flagged ? result.reason : undefined };
};
