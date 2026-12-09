// Pointer, wheel and key events on the live browser view, as agent-browser's input messages in the page's own coordinates.
import { MAX_KEY_NAME, type FrameMeta } from "@cortex/shared";

type Mods = { altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean };
type Rect = { left: number; top: number; width: number; height: number };

/** Chrome's modifier bits: Alt 1, Ctrl 2, Meta 4, Shift 8. The browser runs on Linux, so Command is sent as Control. */
export const modifierBits = (e: Mods) => (e.altKey ? 1 : 0) | (e.ctrlKey || e.metaKey ? 2 : 0) | (e.shiftKey ? 8 : 0);

/** A point on the shown frame, in the page's CSS pixels. */
export function toPage(clientX: number, clientY: number, rect: Rect, meta: FrameMeta) {
  const clamp = (v: number, max: number) => Math.min(max, Math.max(0, v));
  return {
    x: clamp(((clientX - rect.left) / rect.width) * meta.deviceWidth, meta.deviceWidth),
    y: clamp(((clientY - rect.top) / rect.height) * meta.deviceHeight, meta.deviceHeight),
  };
}

const BUTTONS = ["left", "middle", "right"] as const;

export function mouseMessage(eventType: "mousePressed" | "mouseReleased" | "mouseMoved", at: { x: number; y: number }, e: Mods & { button: number; buttons: number }, clickCount = 1) {
  const pressed = e.buttons & 1 ? "left" : e.buttons & 2 ? "right" : e.buttons & 4 ? "middle" : "none";
  return {
    type: "input_mouse" as const,
    eventType,
    ...at,
    button: eventType === "mouseMoved" ? pressed : (BUTTONS[e.button] ?? "none"),
    buttons: e.buttons,
    clickCount: eventType === "mouseMoved" ? 0 : clickCount,
    modifiers: modifierBits(e),
  };
}

export const wheelMessage = (at: { x: number; y: number }, deltaX: number, deltaY: number, mods: Mods) => ({
  type: "input_mouse" as const,
  eventType: "mouseWheel" as const,
  ...at,
  button: "none" as const,
  clickCount: 0,
  deltaX,
  deltaY,
  modifiers: modifierBits(mods),
});

/** A key going down or up. Text goes with a printable key, and Enter, but never with a shortcut. */
export function keyMessage(eventType: "keyDown" | "keyUp", e: Mods & { key: string; code: string; keyCode: number }) {
  const shortcut = (e.ctrlKey || e.metaKey) && !e.altKey;
  const text = eventType === "keyDown" && !shortcut ? (e.key.length === 1 ? e.key : e.key === "Enter" ? "\r" : undefined) : undefined;
  return {
    type: "input_keyboard" as const,
    eventType,
    key: e.key.slice(0, MAX_KEY_NAME),
    code: e.code.slice(0, MAX_KEY_NAME),
    ...(text ? { text } : {}),
    windowsVirtualKeyCode: e.keyCode,
    modifiers: modifierBits(e),
  };
}

/** What the address field holds, as an address: a bare name gets https, anything else is a search. */
export function addressOf(input: string): string {
  const v = input.trim();
  if (/^https?:\/\//i.test(v)) return v;
  if (!/\s/.test(v) && /^[^/]+\.[a-z]{2,}(:\d+)?(\/.*)?$/i.test(v)) return `https://${v}`;
  return `https://duckduckgo.com/?q=${encodeURIComponent(v)}`;
}
