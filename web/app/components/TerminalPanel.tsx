// Human-facing terminal into a session's exec sandbox — connects to routes/terminalWs.ts, which
// proxies exec/src/terminal.ts's PTY. Modeled on BrowserTakeoverPanel's connection/status-state
// shape, but pipes raw bytes to/from an xterm.js Terminal instead of drawing JPEG frames.
//
// Every open tab for the same session shares the SAME running shell (exec/src/terminal.ts's
// registry is per-session, not per-connection) — a deliberate shared-attach, not independent
// terminals, and a dropped connection (reload, wifi blip, sleep) reattaches to that same shell
// rather than a fresh one. See claude-plans/compiled-munching-wombat.md.
import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { X } from "lucide-react";

const API_URL = import.meta.env.VITE_API_URL ?? "";

// Drag-resizable height for the terminal container — clamped so a drag can't shrink it to
// invisible (MIN_HEIGHT) or grow it past a reasonable chunk of the viewport (MAX_HEIGHT).
const MIN_HEIGHT = 160;
const MAX_HEIGHT = 720;
const DEFAULT_HEIGHT = 320;

export function TerminalPanel({ sessionId, onClose }: { sessionId: string; onClose: () => void }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<"connecting" | "live" | "error">("connecting");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [height, setHeight] = useState(DEFAULT_HEIGHT);
  const dragStateRef = useRef<{ startY: number; startHeight: number } | null>(null);

  function onDragStart(e: React.PointerEvent<HTMLDivElement>) {
    dragStateRef.current = { startY: e.clientY, startHeight: height };
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function onDragMove(e: React.PointerEvent<HTMLDivElement>) {
    const drag = dragStateRef.current;
    if (!drag) return;
    const next = drag.startHeight + (e.clientY - drag.startY);
    setHeight(Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, next)));
  }
  function onDragEnd() {
    dragStateRef.current = null;
  }

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const term = new Terminal({ cursorBlink: true, fontSize: 13, scrollback: 5000 });
    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(container);
    fitAddon.fit();

    const base = API_URL || window.location.origin;
    const wsUrl = base.replace(/^http/, "ws") + `/api/sessions/${sessionId}/terminal/ws?cols=${term.cols}&rows=${term.rows}`;
    const ws = new WebSocket(wsUrl);
    ws.binaryType = "arraybuffer";

    ws.onopen = () => setStatus("live");
    ws.onerror = () => setStatus("error");
    ws.onclose = () => setStatus("error");
    ws.onmessage = (evt) => {
      if (typeof evt.data === "string") {
        try {
          const msg = JSON.parse(evt.data);
          if (msg.type === "error") {
            setErrorMessage(typeof msg.error === "string" ? msg.error : null);
            setStatus("error");
          }
        } catch {
          // Ignore — the protocol only sends JSON text frames for control/error messages.
        }
        return;
      }
      term.write(new Uint8Array(evt.data));
    };

    const dataDisposable = term.onData((data) => {
      if (ws.readyState === WebSocket.OPEN) ws.send(new TextEncoder().encode(data));
    });
    const resizeDisposable = term.onResize(({ cols, rows }) => {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "resize", cols, rows }));
    });

    const resizeObserver = new ResizeObserver(() => fitAddon.fit());
    resizeObserver.observe(container);

    return () => {
      resizeObserver.disconnect();
      dataDisposable.dispose();
      resizeDisposable.dispose();
      ws.close();
      term.dispose();
    };
  }, [sessionId]);

  async function handleClose() {
    await fetch(`${API_URL}/api/sessions/${sessionId}/terminal/close`, { method: "POST", credentials: "include" }).catch(
      () => {}
    );
    onClose();
  }

  return (
    <div className="flex flex-col gap-2 rounded-md border border-border p-3">
      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>
          {status === "connecting" && "Connecting to the terminal…"}
          {status === "live" && "Connected."}
          {status === "error" && (errorMessage ?? "Terminal disconnected.")}
        </span>
        <button
          type="button"
          onClick={handleClose}
          title="Close terminal"
          className="flex items-center gap-1 rounded p-1 hover:bg-muted hover:text-foreground"
        >
          <X className="size-3.5" />
        </button>
      </div>
      <div ref={containerRef} style={{ height }} className="w-full overflow-hidden rounded bg-black p-1" />
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize terminal"
        onPointerDown={onDragStart}
        onPointerMove={onDragMove}
        onPointerUp={onDragEnd}
        onPointerCancel={onDragEnd}
        className="-my-1 h-2 w-full cursor-row-resize touch-none select-none rounded hover:bg-muted"
      />
      <p className="text-xs text-muted-foreground">
        Only <code>/workspace</code> persists — shared with every session and the agent, not just this one. All
        tabs here share one live shell. Closing ends it and discards everything else.
      </p>
    </div>
  );
}
