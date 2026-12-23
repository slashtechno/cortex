// The live browser's input while the user has control: pointer, wheel and keys on the shown page, and text from a phone's keyboard or a paste.
import { useEffect, useRef, type FormEvent, type KeyboardEvent, type PointerEvent, type RefObject } from "react";
import type { FrameMeta, LiveClientMessage } from "@cortex/shared";
import { keyMessage, mouseMessage, toPage, wheelMessage } from "./browserInput.ts";

const TAP_SLOP = 8;
const DOUBLE_MS = 400;

/** Handlers for the `canvas` showing the page, to attach only `on` (with control), and for the hidden field, `typer`, that takes text. */
export function usePageInput(o: {
  canvas: RefObject<HTMLCanvasElement | null>;
  typer: RefObject<HTMLTextAreaElement | null>;
  meta: RefObject<FrameMeta | null>;
  on: boolean;
  send: (m: LiveClientMessage) => void;
}) {
  const { canvas, typer, meta, on, send } = o;
  const touch = useRef<{ x: number; y: number; lastY: number; lastX: number; scrolled: boolean } | null>(null);
  const lastPress = useRef({ at: 0, x: 0, y: 0, count: 0 });
  const composing = useRef(false);

  const point = (e: { clientX: number; clientY: number }) => (meta.current && canvas.current ? toPage(e.clientX, e.clientY, canvas.current.getBoundingClientRect(), meta.current) : null);
  const scale = () => (meta.current && canvas.current ? meta.current.deviceWidth / canvas.current.getBoundingClientRect().width : 1);

  // Listened to directly: React's wheel listener is passive, so it cannot keep the panel from scrolling.
  useEffect(() => {
    const c = canvas.current;
    if (!c || !on) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const at = point(e);
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 600 : 1;
      if (at) send(wheelMessage(at, e.deltaX * unit, e.deltaY * unit, e));
    };
    c.addEventListener("wheel", wheel, { passive: false });
    return () => c.removeEventListener("wheel", wheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on]);

  // A touch taps to click and drags to scroll.
  function down(e: PointerEvent<HTMLCanvasElement>) {
    const at = point(e);
    if (!at) return;
    canvas.current?.focus({ preventScroll: true });
    canvas.current?.setPointerCapture(e.pointerId);
    if (e.pointerType === "touch") {
      touch.current = { x: e.clientX, y: e.clientY, lastX: e.clientX, lastY: e.clientY, scrolled: false };
      return;
    }
    const p = lastPress.current;
    const again = e.timeStamp - p.at < DOUBLE_MS && Math.hypot(at.x - p.x, at.y - p.y) < 6;
    lastPress.current = { at: e.timeStamp, ...at, count: again ? Math.min(3, p.count + 1) : 1 };
    send(mouseMessage("mousePressed", at, e, lastPress.current.count));
  }
  function move(e: PointerEvent<HTMLCanvasElement>) {
    const at = point(e);
    if (!at) return;
    const t = touch.current;
    if (e.pointerType === "touch" && t) {
      if (!t.scrolled && Math.hypot(e.clientX - t.x, e.clientY - t.y) < TAP_SLOP) return;
      t.scrolled = true;
      send(wheelMessage(at, (t.lastX - e.clientX) * scale(), (t.lastY - e.clientY) * scale(), e));
      t.lastX = e.clientX;
      t.lastY = e.clientY;
      return;
    }
    send(mouseMessage("mouseMoved", at, e));
  }
  function up(e: PointerEvent<HTMLCanvasElement>) {
    const at = point(e);
    if (!at) return;
    if (e.pointerType === "touch") {
      const t = touch.current;
      touch.current = null;
      if (t && !t.scrolled) {
        const press = { ...e, button: 0, buttons: 1 };
        send(mouseMessage("mousePressed", at, press));
        send(mouseMessage("mouseReleased", at, { ...press, buttons: 0 }));
      }
      return;
    }
    send(mouseMessage("mouseReleased", at, e, lastPress.current.count));
  }

  function key(e: KeyboardEvent<HTMLElement>, type: "keyDown" | "keyUp") {
    // Paste lands in the hidden field (Safari fires no paste on a canvas), which sends it as text; the shortcut itself is not sent.
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "v") {
      if (type === "keyDown") typer.current?.focus({ preventScroll: true });
      return;
    }
    e.preventDefault();
    send(keyMessage(type, e));
  }
  const pressKey = (name: "Enter" | "Backspace") => {
    const base = { key: name, code: name, keyCode: name === "Enter" ? 13 : 8, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false };
    send(keyMessage("keyDown", base));
    send(keyMessage("keyUp", base));
  };

  const sendText = (el: HTMLTextAreaElement) => {
    if (el.value) send({ type: "step", step: { kind: "text", text: el.value } });
    el.value = "";
  };
  // Text is sent whole once composed, and Backspace and Enter as keys.
  function typed(e: FormEvent<HTMLTextAreaElement>) {
    if (composing.current) return;
    const el = e.currentTarget;
    const kind = (e.nativeEvent as InputEvent).inputType ?? "";
    if (kind.startsWith("delete")) pressKey("Backspace");
    else if (kind === "insertLineBreak") pressKey("Enter");
    else sendText(el);
    el.value = "";
    // A paste from a keyboard goes back to the page; a phone keeps typing here.
    if (kind === "insertFromPaste" && matchMedia("(pointer: fine)").matches) canvas.current?.focus({ preventScroll: true });
  }

  return {
    page: {
      onPointerDown: down,
      onPointerMove: move,
      onPointerUp: up,
      onPointerCancel: () => void (touch.current = null),
      onContextMenu: (e: { preventDefault: () => void }) => e.preventDefault(),
      onKeyDown: (e: KeyboardEvent<HTMLElement>) => key(e, "keyDown"),
      onKeyUp: (e: KeyboardEvent<HTMLElement>) => key(e, "keyUp"),
    },
    text: {
      onInput: typed,
      onCompositionStart: () => void (composing.current = true),
      onCompositionEnd: (e: { currentTarget: HTMLTextAreaElement }) => {
        composing.current = false;
        sendText(e.currentTarget);
      },
    },
  };
}
