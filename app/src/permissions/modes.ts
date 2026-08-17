// Capability-bucket + classifier pipeline. The classifier is checked only when
// the capability-approval gate does NOT already require asking — a backstop for
// dangerous mode (which has no other friction) and the always-checked real-browser
// path, not an additional check on every ask-mode call once a bucket is approved.
// Re-derive this from the code below before changing it, not from memory.
import { getSession } from "../db/sessions.ts";
import { isCapabilityApproved } from "../db/approvals.ts";
import { getSnapshot } from "../db/events.ts";
import { classify } from "../classifier/classify.ts";
import type { PermissionCheck } from "../run/loop.ts";

// Explicit per-session opt-in, never auto-detected. Exported so tools/browser.ts
// can refuse browser_* calls with a clear message rather than failing deep inside
// the CDP subprocess wrapper.
export function isRealBrowserActive(sessionId: string): boolean {
  return getSession(sessionId)?.realBrowserEnabled ?? false;
}

// Shared by tools/browser.ts and routes/browserWs.ts so both agree on the same
// session's browser without duplicating the isRealBrowserActive check.
export function browserModeFor(sessionId: string): "real" | "isolated" {
  return isRealBrowserActive(sessionId) ? "real" : "isolated";
}

function formatCall(toolName: string, description: string, args: unknown): string {
  const call = `${toolName}(${JSON.stringify(args)})`;
  const truncated = call.length <= 300 ? call : call.slice(0, 297) + "...";
  return `${truncated}\nTool description: ${description}`;
}

function getGoal(sessionId: string): string {
  const first = getSnapshot(sessionId).find((e) => e.payload.type === "user.message");
  return first ? (first.payload as { text: string }).text : "";
}

export const checkPermission: PermissionCheck = async (sessionId, call) => {
  if (call.capability === null) return { allowed: true };

  const session = getSession(sessionId);
  if (!session) return { allowed: false };
  const mode = session.mode;

  if (mode === "basic") return { allowed: false }; // safety net; tool filtering should already exclude this

  // Always pauses — a CAPTCHA/2FA/login wall needs an actual human action, not a
  // trust decision, so no prior approval or mode default can skip it.
  if (call.capability === "browser_takeover") return { allowed: false };

  const needsCapabilityCheck = mode === "ask" && !isCapabilityApproved(sessionId, call.capability);

  let risky = false;
  let reason: string | undefined;
  if (!needsCapabilityCheck) {
    const detail = formatCall(call.toolName, call.description, call.args);
    if (call.capability === "browser") {
      if (await isRealBrowserActive(sessionId)) {
        const result = await classify(getGoal(sessionId), detail);
        risky = result.flagged;
        reason = result.reason;
      }
    } else if (mode === "dangerous") {
      const result = await classify(getGoal(sessionId), detail);
      risky = result.flagged;
      reason = result.reason;
    }
  }

  return { allowed: !(needsCapabilityCheck || risky), reason: risky ? reason : undefined };
};
