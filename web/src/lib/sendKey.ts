// The key that sends a message box: Cmd or Ctrl+Enter anywhere; plain Enter only with a mouse or trackpad, so a phone's Enter is a new line.
import type { KeyboardEvent } from "react";

export function isSendKey(e: KeyboardEvent): boolean {
  if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return false;
  return e.metaKey || e.ctrlKey || matchMedia("(pointer: fine)").matches;
}
