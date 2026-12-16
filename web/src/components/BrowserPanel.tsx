// The task's browser, live: watch the agent's steps, take control to click and type (a captcha, a sign-in), and hand it back.
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type PointerEvent } from "react";
import { ArrowLeft, ArrowRight, Globe, Hand, Keyboard, LoaderCircle, RotateCw, X } from "lucide-react";
import type { TaskItem, ToolItem } from "@cortex/shared";
import { api } from "../lib/api.ts";
import { cn } from "../lib/cn.ts";
import { control as field } from "../lib/control.ts";
import { addressOf, keyMessage, mouseMessage, toPage, wheelMessage } from "../lib/browserInput.ts";
import { isHandover, useLiveBrowser } from "../lib/liveBrowser.ts";
import { Button, errorText } from "./Form.tsx";
import { Clamp } from "./Clamp.tsx";

const TAP_SLOP = 8;
const DOUBLE_MS = 400;

const isBrowser = (i: TaskItem): i is ToolItem => i.kind === "tool" && i.tool === "browser";

export function BrowserPanel({ taskId, items, onClose }: { taskId: string; items: TaskItem[]; onClose: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const typer = useRef<HTMLTextAreaElement>(null);
  const live = useLiveBrowser(taskId, canvas);
  const { state, tabs, meta, size, send } = live;
  const mine = state?.control === "you";
  const open = !!state?.open;
  const handover = items.findLast((i): i is ToolItem => isBrowser(i) && isHandover(i) && i.state === "waiting" && !!i.actionId);
  const stepping = items.some((i) => isBrowser(i) && !isHandover(i) && i.state === "running");
  const active = tabs.find((t) => t.active);
  // What the user is typing; otherwise the address shows the page's.
  const [editingAddress, setTyped] = useState<string | null>(null);
  const [box, setBox] = useState({ width: 0, height: 0 });
  const [hint, setHint] = useState(false);
  const [deciding, setDeciding] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const error = failed ?? live.error;
  const dismiss = () => (setFailed(null), live.clearError());
  const wantControl = useRef(false);

  // The stage's size: the frame fits it, and with control the page is sized to it.
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setBox({ width: Math.floor(e!.contentRect.width), height: Math.floor(e!.contentRect.height) }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const viewport = () => ({ width: box.width, height: box.height, scale: Math.min(2, Math.max(1, devicePixelRatio || 1)) });
  useEffect(() => {
    if (!mine || !box.width || !size || (Math.abs(size.width - box.width) < 3 && Math.abs(size.height - box.height) < 3)) return;
    const t = setTimeout(() => send({ type: "step", step: { kind: "viewport", ...viewport() } }), 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mine, box.width, box.height]);

  // A page the user opened themselves comes up with control, since they opened it to use it.
  useEffect(() => {
    if (open && wantControl.current && state?.control === null) {
      wantControl.current = false;
      send({ type: "control", take: true, ...viewport() });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, state?.control]);

  // The task's own steps may open a browser while the panel waits on an empty one.
  const steps = items.filter(isBrowser).length;
  useEffect(() => {
    if (!open) send({ type: "check" });
  }, [steps, open, send]);

  const take = () => send({ type: "control", take: true, ...viewport() });
  const giveBack = () => send({ type: "control", take: false });

  const address = editingAddress ?? active?.url ?? state?.last?.url ?? "";

  function go(e: FormEvent) {
    e.preventDefault();
    const url = addressOf(address);
    if (!address.trim()) return;
    setTyped(null);
    if (!open) wantControl.current = true;
    send({ type: "step", step: { kind: "open", url } });
    (document.activeElement as HTMLElement | null)?.blur();
  }

  async function decide(d: "approve" | "deny") {
    if (!handover?.actionId) return;
    setDeciding(true);
    setFailed(null);
    try {
      if (mine) giveBack();
      await api.decide(handover.actionId, d);
    } catch (e) {
      setFailed(errorText(e));
    } finally {
      setDeciding(false);
    }
  }

  // Pointer input, scaled from the shown frame to the page. A touch taps to click and drags to scroll.
  const touch = useRef<{ x: number; y: number; lastY: number; lastX: number; scrolled: boolean } | null>(null);
  const lastPress = useRef({ at: 0, x: 0, y: 0, count: 0 });
  const point = (e: { clientX: number; clientY: number }) => (meta.current && canvas.current ? toPage(e.clientX, e.clientY, canvas.current.getBoundingClientRect(), meta.current) : null);
  const scale = () => (meta.current && canvas.current ? meta.current.deviceWidth / canvas.current.getBoundingClientRect().width : 1);

  function down(e: PointerEvent<HTMLCanvasElement>) {
    if (!mine) return setHint(true);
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
    if (!mine) return;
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
    if (!mine) return;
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

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const wheel = (e: WheelEvent) => {
      if (!mine) return;
      e.preventDefault();
      const at = point(e);
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 600 : 1;
      if (at) send(wheelMessage(at, e.deltaX * unit, e.deltaY * unit, e));
    };
    c.addEventListener("wheel", wheel, { passive: false });
    return () => c.removeEventListener("wheel", wheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mine]);

  function key(e: KeyboardEvent<HTMLElement>, type: "keyDown" | "keyUp") {
    if (!mine) return;
    // Paste lands in the hidden field (Safari fires no paste on a canvas), which sends it as text; the shortcut itself is not sent.
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "v") {
      if (type === "keyDown") typer.current?.focus({ preventScroll: true });
      return;
    }
    e.preventDefault();
    send(keyMessage(type, e));
  }
  const pressKey = (k: string, code = k) => {
    const base = { key: k, code, keyCode: k === "Enter" ? 13 : k === "Backspace" ? 8 : 0, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false };
    send(keyMessage("keyDown", base));
    send(keyMessage("keyUp", base));
  };

  // A phone's keyboard types into a hidden field; its text is sent whole, and Backspace and Enter as keys.
  const composing = useRef(false);
  function typed(e: FormEvent<HTMLTextAreaElement>) {
    const el = e.currentTarget;
    const kind = (e.nativeEvent as InputEvent).inputType ?? "";
    if (composing.current) return;
    if (kind.startsWith("delete")) pressKey("Backspace");
    else if (kind === "insertLineBreak") pressKey("Enter");
    else if (el.value) send({ type: "step", step: { kind: "text", text: el.value } });
    el.value = "";
    // A paste from a keyboard goes back to the page; a phone keeps typing here.
    if (kind === "insertFromPaste" && matchMedia("(pointer: fine)").matches) canvas.current?.focus({ preventScroll: true });
  }

  const fit = size && box.width ? Math.min(1, box.width / size.width, box.height / size.height) : 1;
  const busy = !!handover;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-14 shrink-0 items-center gap-1 border-b border-rule px-[var(--gutter)]">
        <button type="button" onClick={onClose} aria-label="Close" className="press -ml-2 inline-flex size-9 shrink-0 items-center justify-center rounded-1 text-ink-2">
          <X size={18} strokeWidth={1.75} aria-hidden />
        </button>
        {(
          [
            ["back", ArrowLeft, "Back"],
            ["forward", ArrowRight, "Forward"],
            ["reload", RotateCw, "Reload"],
          ] as const
        ).map(([kind, Icon, label]) => (
          <button
            key={kind}
            type="button"
            aria-label={label}
            title={mine ? label : "Take control to use the page"}
            disabled={!mine}
            onClick={() => send({ type: "step", step: { kind } })}
            className={cn("press inline-flex size-8 shrink-0 items-center justify-center rounded-1 text-ink-2 disabled:opacity-40", kind === "forward" && "max-sm:hidden")}
          >
            <Icon size={16} strokeWidth={1.75} aria-hidden />
          </button>
        ))}
        <form onSubmit={go} className="ml-1 min-w-0 flex-1">
          <input
            aria-label="Address"
            value={address}
            onChange={(e) => setTyped(e.target.value)}
            onFocus={(e) => (setTyped(address), e.currentTarget.select())}
            onBlur={() => setTyped(null)}
            readOnly={open && !mine}
            placeholder="Search or enter an address"
            inputMode="url"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            className={cn(field, "h-8 font-mono text-2", open && !mine && "text-ink-2")}
          />
        </form>
      </div>

      {tabs.length > 1 && (
        <div role="tablist" aria-label="Tabs" className="flex shrink-0 gap-1 overflow-x-auto border-b border-rule px-[var(--gutter)] py-1.5">
          {tabs.map((t) => (
            <button
              key={t.tabId}
              type="button"
              role="tab"
              aria-selected={t.active}
              disabled={!mine && !t.active}
              title={t.url}
              onClick={() => !t.active && send({ type: "step", step: { kind: "tab", id: t.tabId } })}
              className={cn("press h-7 max-w-48 shrink-0 truncate rounded-1 px-2.5 text-2", t.active ? "bg-ink-wash text-ink" : "text-ink-2 disabled:opacity-50")}
            >
              {t.title || t.url || "New tab"}
            </button>
          ))}
        </div>
      )}

      <div
        hidden={!open && !busy && !error}
        className={cn("flex min-h-11 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b px-[var(--gutter)] py-1.5 text-2", busy ? "border-signal bg-signal-wash" : "border-rule")}
      >
        <p className="flex min-w-0 flex-1 items-center gap-2">
          {busy ? (
            <>
              <Hand size={15} strokeWidth={1.75} aria-hidden className="shrink-0 text-signal-ink" />
              <span className="min-w-0 font-medium text-ink">{String(handover.args.reason ?? "Take over the browser")}</span>
            </>
          ) : mine ? (
            <span className="text-ink">You have control</span>
          ) : state?.control === "other" ? (
            <span className="text-ink-2">In use on another device</span>
          ) : stepping ? (
            <>
              <LoaderCircle size={14} strokeWidth={1.75} aria-hidden className="shrink-0 animate-spin text-ink-3" />
              <span className="text-ink-2">Running a browser step</span>
            </>
          ) : (
            <span className="text-ink-2">Watching</span>
          )}
        </p>
        <div className="flex shrink-0 items-center gap-1.5">
          {mine && (
            <button
              type="button"
              aria-label="Keyboard"
              onClick={() => typer.current?.focus()}
              className="press hidden size-8 items-center justify-center rounded-1 text-ink-2 pointer-coarse:inline-flex"
            >
              <Keyboard size={16} strokeWidth={1.75} aria-hidden />
            </button>
          )}
          {open && !mine && (
            <Button variant={busy ? "primary" : "outline"} className="h-8" onClick={take}>
              Take control
            </Button>
          )}
          {mine && !busy && (
            <Button className="h-8" onClick={giveBack}>
              Hand back
            </Button>
          )}
          {busy && (
            <>
              <Button variant="quiet" className="h-8" disabled={deciding} onClick={() => void decide("deny")}>
                Skip
              </Button>
              {mine && (
                <Button variant="primary" className="h-8" disabled={deciding} onClick={() => void decide("approve")}>
                  {deciding ? "Handing back" : "Done"}
                </Button>
              )}
            </>
          )}
        </div>
        {error && (
          <p role="alert" className="flex w-full items-center gap-2 text-fail">
            <span className="min-w-0 flex-1">{error}</span>
            <button type="button" aria-label="Dismiss" onClick={dismiss} className="press inline-flex size-6 items-center justify-center rounded-1">
              <X size={13} strokeWidth={1.75} aria-hidden />
            </button>
          </p>
        )}
      </div>

      <div ref={stage} className="relative min-h-0 flex-1 overflow-hidden bg-paper-sunk">
        <div className="absolute inset-0 flex items-start justify-center">
          <canvas
            ref={canvas}
            tabIndex={mine ? 0 : -1}
            aria-label={mine ? "The page; you have control" : "The page"}
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={up}
            onPointerCancel={() => (touch.current = null)}
            onContextMenu={(e) => mine && e.preventDefault()}
            onKeyDown={(e) => key(e, "keyDown")}
            onKeyUp={(e) => key(e, "keyUp")}
            style={size ? { width: size.width * fit, height: size.height * fit } : { display: "none" }}
            className={cn("block bg-raised outline-none", mine ? "cursor-default touch-none ring-2 ring-signal ring-inset" : "cursor-not-allowed")}
          />
        </div>
        <textarea
          ref={typer}
          aria-label="Type into the page"
          tabIndex={-1}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          onInput={typed}
          onCompositionStart={() => (composing.current = true)}
          onCompositionEnd={(e) => {
            composing.current = false;
            const el = e.currentTarget;
            if (el.value) send({ type: "step", step: { kind: "text", text: el.value } });
            el.value = "";
          }}
          className="pointer-events-none absolute top-0 left-0 size-px resize-none text-base opacity-0"
        />

        {hint && !mine && open && (
          <div className="absolute inset-x-0 bottom-4 flex justify-center px-4">
            <p className="flex items-center gap-3 rounded-2 border border-rule-strong bg-raised px-3 py-2 text-2 shadow-float">
              Take control to use the page
              <Button variant="primary" className="h-7 px-3" onClick={() => (setHint(false), take())}>
                Take control
              </Button>
            </p>
          </div>
        )}

        {live.link !== "live" ? (
          <Cover>
            <LoaderCircle size={18} strokeWidth={1.75} aria-hidden className="animate-spin text-ink-3" />
            <p>{live.link === "connecting" ? "Connecting" : "Reconnecting"}</p>
          </Cover>
        ) : state && !open ? (
          <Cover>
            <Globe size={22} strokeWidth={1.5} aria-hidden className="text-ink-3" />
            {state.last ? (
              <>
                <p className="text-ink">The browser closed</p>
                <div className="w-full">
                  <Clamp lines={2} className="font-mono text-1 break-all text-ink-3">
                    {state.last.url}
                  </Clamp>
                </div>
                <Button
                  variant="primary"
                  onClick={() => {
                    wantControl.current = true;
                    send({ type: "step", step: { kind: "open", url: state.last!.url } });
                  }}
                >
                  Reopen
                </Button>
              </>
            ) : (
              <>
                <p className="text-ink">No page open</p>
                <p className="text-ink-3">Enter an address above, or ask in the task.</p>
              </>
            )}
          </Cover>
        ) : (
          open &&
          !size && (
            <Cover>
              <LoaderCircle size={18} strokeWidth={1.75} aria-hidden className="animate-spin text-ink-3" />
              <p>Loading the page</p>
            </Cover>
          )
        )}
      </div>
    </div>
  );
}

function Cover({ children }: { children: React.ReactNode }) {
  return <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-6 text-center text-2 text-ink-2">{children}</div>;
}
