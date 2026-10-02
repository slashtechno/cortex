import type { KeyboardEvent } from "react";

/** Enter without Shift, ignoring the Enter that confirms an IME composition (Safari reports that one with keyCode 229). */
export function isPlainEnter(e: Pick<KeyboardEvent, "key" | "shiftKey" | "nativeEvent">): boolean {
  return e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229;
}

/** onKeyDown handler that runs `action` on a plain Enter and suppresses the default. */
export function onEnter(action: () => void) {
  return (e: KeyboardEvent) => {
    if (!isPlainEnter(e)) return;
    e.preventDefault();
    action();
  };
}
