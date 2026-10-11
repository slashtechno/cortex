import type { ChatItem } from "@cortex/shared";

const TAKEOVER_TOOL = "browser_request_takeover";

/** Whether the agent has used its browser, and the approval it is waiting on while it needs the user to drive. */
export function browserActivity(items: ChatItem[]) {
  const used = items.some((i) => i.kind === "tool" && i.name.startsWith("browser_"));
  const takeover = items.find((i): i is Extract<ChatItem, { kind: "approval" }> => i.kind === "approval" && i.state === "pending" && i.tool === TAKEOVER_TOOL);
  return { used, takeover };
}

/** Opens the live browser in its own window; opening it again reuses that window. */
export function openBrowserWindow(sessionId: string): void {
  window.open(`/browser?session=${encodeURIComponent(sessionId)}`, `cortex-browser-${sessionId}`, "popup,width=1200,height=800");
}
