// Shortcuts with Cmd on Apple platforms and Ctrl elsewhere. Safari has no userAgentData, and iPadOS reports MacIntel.
import type { KeyboardEvent } from "react";

const platform = typeof navigator === "undefined" ? "" : ((navigator as { userAgentData?: { platform: string } }).userAgentData?.platform ?? navigator.platform);
const apple = ["mac", "iphone", "ipad", "ios"].some((p) => platform.toLowerCase().startsWith(p));

export const SEARCH_KEY = apple ? "⌘K" : "Ctrl K";
/** Shown on a send button; Enter alone is a new line. */
export const SEND_KEY = { label: apple ? "⌘↵" : "Ctrl+Enter", aria: apple ? "Meta+Enter" : "Control+Enter" };

/** Cmd or Ctrl+Enter sends a message box, on every device. */
export const isSendKey = (e: KeyboardEvent) => e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing;
