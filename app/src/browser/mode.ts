import { getSession } from "../db/sessions.ts";

// Per-session opt-in for the user's real, logged-in browser. While it is on, browser tool calls
// are "egress"; the default isolated throwaway browser is "sandboxed".
export function isRealBrowserActive(sessionId: string): boolean {
  return getSession(sessionId)?.realBrowserEnabled ?? false;
}

export function browserModeFor(sessionId: string): "real" | "isolated" {
  return isRealBrowserActive(sessionId) ? "real" : "isolated";
}
