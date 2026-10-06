// Human-facing terminal into a session's exec sandbox: routes/terminalWs.ts proxies exec's PTY
// to an xterm.js Terminal. Every tab for a session attaches to the same shell, and a dropped
// connection reattaches to it; exec replays its buffer, so the screen is reset on each open.
import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { X } from "lucide-react";
import { api, wsUrl } from "../lib/api.ts";
import { useWebSocketStatus } from "../lib/useWebSocketStatus.ts";
import { IconButton } from "./IconButton.tsx";

// Drag-resizable height, clamped so the terminal can neither vanish nor take over the viewport.
const MIN_HEIGHT = 160;
const MAX_HEIGHT = 720;
const DEFAULT_HEIGHT = 320;

export function TerminalPanel({ sessionId, onClose }: { sessionId: string; onClose: () => void }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const [socketUrl, setSocketUrl] = useState<string | null>(null);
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

  const { status, errorMessage, send } = useWebSocketStatus(socketUrl, {
    binaryType: "arraybuffer",
    onOpen(ws) {
      const term = termRef.current;
      if (!term) return;
      term.reset();
      ws.send(JSON.stringify({ type: "resize", cols: term.cols, rows: term.rows }));
    },
    onMessage(evt, fail) {
      if (typeof evt.data === "string") {
        try {
          const msg = JSON.parse(evt.data);
          if (msg.type === "error") fail(typeof msg.error === "string" ? msg.error : null);
        } catch {
          // Text frames are JSON control messages; anything else is ignored.
        }
        return;
      }
      termRef.current?.write(new Uint8Array(evt.data));
    },
  });

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const term = new Terminal({ cursorBlink: true, fontSize: 13, scrollback: 5000 });
    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(container);
    fitAddon.fit();
    termRef.current = term;
    setSocketUrl(wsUrl(`/api/sessions/${sessionId}/terminal/ws?cols=${term.cols}&rows=${term.rows}`));

    const dataDisposable = term.onData((data) => send(new TextEncoder().encode(data)));
    const resizeDisposable = term.onResize(({ cols, rows }) => send(JSON.stringify({ type: "resize", cols, rows })));
    const resizeObserver = new ResizeObserver(() => fitAddon.fit());
    resizeObserver.observe(container);

    return () => {
      resizeObserver.disconnect();
      dataDisposable.dispose();
      resizeDisposable.dispose();
      termRef.current = null;
      setSocketUrl(null);
      term.dispose();
    };
  }, [sessionId, send]);

  async function handleClose() {
    // Drop the socket first, so closing the shell isn't mistaken for a dropped connection and reattached.
    setSocketUrl(null);
    // The panel closes even if the request fails; the server releases the shell after a grace period once its socket closes.
    await api.sessions[":id"].terminal.close.$post({ param: { id: sessionId } }).catch(() => {});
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
        <IconButton label="Close terminal" onClick={handleClose} className="hover:bg-muted hover:text-foreground">
          <X className="size-3.5" />
        </IconButton>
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
        Only <code>/workspace</code> persists. It is this chat's own folder, shared with the agent; <code>/workspace/shared</code>
        is the folder every chat sees. All tabs here share one live shell. Closing ends it and discards everything else.
      </p>
    </div>
  );
}
