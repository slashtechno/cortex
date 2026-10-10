import { getSession } from "../db/sessions.ts";

// Per-chat opt-in for the user's real, logged-in browser. While it is on, browser tool calls ask
// like any other change made on the user's behalf; the default isolated browser never asks.
export function isRealBrowserActive(sessionId: string): boolean {
  return getSession(sessionId)?.realBrowserEnabled ?? false;
}

export function browserModeFor(sessionId: string): "real" | "isolated" {
  return isRealBrowserActive(sessionId) ? "real" : "isolated";
}
