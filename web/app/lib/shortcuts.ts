import { useEffect, useRef } from "react";

export type ShortcutAction = "help" | "newChat" | "focusComposer" | "stop" | "toggleMode" | "prevChat" | "nextChat";

export const SHORTCUTS: { action: ShortcutAction; keys: string[]; label: string }[] = [
  { action: "newChat", keys: ["n"], label: "New chat" },
  { action: "focusComposer", keys: ["/"], label: "Focus the message box" },
  { action: "stop", keys: ["s"], label: "Stop the running chat" },
  { action: "toggleMode", keys: ["m"], label: "Switch between Strict and Auto" },
  { action: "prevChat", keys: ["["], label: "Previous chat" },
  { action: "nextChat", keys: ["]"], label: "Next chat" },
  { action: "help", keys: ["?"], label: "Show these shortcuts" },
];

const KEY_ACTIONS: Record<string, ShortcutAction> = { "?": "help", n: "newChat", "/": "focusComposer", s: "stop", m: "toggleMode", "[": "prevChat", "]": "nextChat" };

export interface KeyLike {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  target?: EventTarget | { tagName?: string; isContentEditable?: boolean } | null;
}

/** The action a key press means, or null: nothing fires with a modifier held, inside a text field, or while a dialog is open. */
export function actionForKey(e: KeyLike, state: { dialogOpen: boolean }): ShortcutAction | null {
  if (state.dialogOpen || e.ctrlKey || e.metaKey || e.altKey) return null;
  const target = e.target as { tagName?: string; isContentEditable?: boolean } | null | undefined;
  const tag = target?.tagName?.toUpperCase();
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target?.isContentEditable) return null;
  return KEY_ACTIONS[e.key] ?? null;
}

/** Runs `handler` for shortcut presses. The newest handler is always the one called. */
export function useShortcuts(handler: (action: ShortcutAction, e: KeyboardEvent) => void) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const action = actionForKey(e, { dialogOpen: !!document.querySelector('[role="dialog"]') });
      if (!action) return;
      e.preventDefault();
      ref.current(action, e);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
