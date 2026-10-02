// Keeps a session's sandbox alive past the run-lifecycle teardown while a human terminal
// (routes/terminalWs.ts) is attached, or within its reconnect grace window.
const pinned = new Map<string, { releaseTimer?: ReturnType<typeof setTimeout> }>();
const TERMINAL_RELEASE_GRACE_MS = 90_000;

export function pinForTerminal(sessionId: string): void {
  const existing = pinned.get(sessionId);
  if (existing?.releaseTimer) clearTimeout(existing.releaseTimer);
  pinned.set(sessionId, {});
}

// Used when the WebSocket drops without an explicit close (reload, wifi blip, sleep), so a
// reconnect inside the window finds the same container and shell.
export function scheduleTerminalRelease(sessionId: string, graceMs = TERMINAL_RELEASE_GRACE_MS): void {
  const entry = pinned.get(sessionId);
  if (!entry) return;
  if (entry.releaseTimer) clearTimeout(entry.releaseTimer);
  entry.releaseTimer = setTimeout(() => pinned.delete(sessionId), graceMs);
}

export function releaseTerminalPinNow(sessionId: string): void {
  const entry = pinned.get(sessionId);
  if (entry?.releaseTimer) clearTimeout(entry.releaseTimer);
  pinned.delete(sessionId);
}

export function isPinnedForTerminal(sessionId: string): boolean {
  return pinned.has(sessionId);
}
