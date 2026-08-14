// Capability-bucket + classifier pipeline. Ported faithfully from
// src/cortex/tools/spec.py's _needs_capability_check / _risky — including a
// nuance easy to get wrong by re-deriving from memory instead of the source:
// the classifier is checked ONLY when the capability-approval gate does NOT
// already require asking (i.e. it's a backstop for cases with no per-call
// friction otherwise), and for any capability other than "browser" it only
// fires in dangerous mode. In ask mode, once a bucket is approved for the
// session, further calls in that bucket get no additional classifier
// scrutiny — the one approval-ask IS the friction for ask mode; the
// classifier's job is specifically to backstop dangerous mode (which has
// none) and the always-checked real-browser path (which bypasses every
// other structural containment).
import { getSession } from "../db/sessions.ts";
import { isCapabilityApproved } from "../db/approvals.ts";
import { getSnapshot } from "../db/events.ts";
import { classify } from "../classifier/classify.ts";
import type { PermissionCheck } from "../run/loop.ts";

// Explicit per-session opt-in (never auto-detected) — toggled via
// PATCH /sessions/:id/real-browser (routes/chat.ts), read from the
// `real_browser_enabled` column (db/sessions.ts). Exported so
// tools/browser.ts can refuse browser_* calls with a clear message when a
// session hasn't opted in, instead of leaving it to fail deep inside the
// CDP subprocess wrapper.
export function isRealBrowserActive(sessionId: string): boolean {
  return getSession(sessionId)?.realBrowserEnabled ?? false;
}

// Which agent-browser instance this session's browser_* tools (and the
// live-view WS relay) should drive — real (CDP-attached) or this session's
// own isolated Chromium. Shared by tools/browser.ts and routes/browserWs.ts
// so both agree on the same session's browser without duplicating the
// isRealBrowserActive check.
export function browserModeFor(sessionId: string): "real" | "isolated" {
  return isRealBrowserActive(sessionId) ? "real" : "isolated";
}

function formatCall(toolName: string, args: unknown): string {
  const call = `${toolName}(${JSON.stringify(args)})`;
  return call.length <= 300 ? call : call.slice(0, 297) + "...";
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

  // browser_request_takeover always pauses — a CAPTCHA/2FA/login wall needs
  // an actual human action, not a trust decision, so neither a prior
  // session-scope approval of this bucket nor dangerous mode's "no other
  // friction" default should skip the pause the way they do for every
  // other capability.
  if (call.capability === "browser_takeover") return { allowed: false };

  const needsCapabilityCheck = mode === "ask" && !isCapabilityApproved(sessionId, call.capability);

  let risky = false;
  if (!needsCapabilityCheck) {
    const detail = formatCall(call.toolName, call.args);
    if (call.capability === "browser") {
      if (await isRealBrowserActive(sessionId)) {
        const result = await classify(getGoal(sessionId), detail);
        risky = result.flagged;
      }
    } else if (mode === "dangerous") {
      const result = await classify(getGoal(sessionId), detail);
      risky = result.flagged;
    }
  }

  return { allowed: !(needsCapabilityCheck || risky) };
};
