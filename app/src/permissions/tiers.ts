// Three-tier trust model, replacing the old capability-bucket + basic/ask/dangerous mode ladder.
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
import { getSession } from "../db/sessions.ts";
import { classify } from "../classifier/classify.ts";
import type { PermissionCheck } from "../run/loop.ts";

// Explicit per-session opt-in, never auto-detected. Exported so tools/browser.ts can refuse
// browser_* calls with a clear message rather than failing deep inside the CDP subprocess
// wrapper, and so its dynamicTrust can escalate "egress" only when this is true — the isolated
// throwaway browser (no login state, disposable) is sandboxed; the SAME tool becomes egress the
// moment it's driving the user's real, logged-in browser.
export function isRealBrowserActive(sessionId: string): boolean {
  return getSession(sessionId)?.realBrowserEnabled ?? false;
}

// Shared by tools/browser.ts and routes/browserWs.ts so both agree on the same
// session's browser without duplicating the isRealBrowserActive check.
export function browserModeFor(sessionId: string): "real" | "isolated" {
  return isRealBrowserActive(sessionId) ? "real" : "isolated";
}

// Heuristic extraction of "where is this going" from a tool call's args, for tier-3 classify().
// Tool-specific fields (url, to, recipient, destination, host) are checked in order; falling
// back to the tool name keeps classify() from ever receiving nothing to judge against.
function describeDestination(toolName: string, args: unknown): string {
  if (args && typeof args === "object") {
    const a = args as Record<string, unknown>;
    for (const key of ["url", "to", "recipient", "destination", "host", "channel"]) {
      if (typeof a[key] === "string") return a[key] as string;
    }
  }
  return toolName;
}

function describePayload(args: unknown): string {
  const json = JSON.stringify(args ?? {});
  return json.length <= 2000 ? json : json.slice(0, 2000) + "...";
}

// Egress classification, shared by both code paths that can produce outbound traffic:
// checkPermission below (a tool's own execute() sends directly, e.g. a skill's network capability)
// and sandbox/egressProxy.ts (a raw shell command inside the sandbox routes through the proxy,
// which calls this same function for any non-allowlisted destination). Keeping one function
// means the tier-3 gate can't drift between the two paths.
export async function classifyEgress(
  toolName: string,
  args: unknown
): Promise<{ flagged: boolean; reason: string }> {
  return classify(describeDestination(toolName, args), describePayload(args));
}

export const checkPermission: PermissionCheck = async (sessionId, call) => {
  // A CAPTCHA/2FA/login wall needs an actual human action, not a trust decision — always pauses,
  // regardless of trust tier.
  if (call.alwaysRequiresHuman) {
    return { allowed: false, reason: "This action needs a human to complete it directly." };
  }

  if (call.trust === "sandboxed") return { allowed: true };

  // trust === "egress": classified per call, every time, on this call's own destination+payload —
  // no session-level bucket approval persists across calls, since each call's content is judged
  // on its own merits (approving one send says nothing about the next one's content).
  const result = await classifyEgress(call.toolName, call.args);
  return { allowed: !result.flagged, reason: result.flagged ? result.reason : undefined };
};
