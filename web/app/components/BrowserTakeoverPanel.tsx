// Live view + remote control for the agent's browser. Connects to
// routes/browserWs.ts (cookie-authenticated, same-origin), which proxies
// agent-browser's own stream protocol (see agent-browser's
// references/streaming.md): the server pushes base64-JPEG `frame` messages,
// and this sends `input_mouse`/`input_keyboard` back to drive the page —
// works for both browser modes (real or this session's isolated Chromium),
// since browserModeFor decides which one server-side.
import { useEffect, useRef, useState } from "react";
import { Lock } from "lucide-react";
import { cn } from "../lib/cn.ts";

const API_URL = import.meta.env.VITE_API_URL ?? "";

interface FrameMeta {
  deviceWidth: number;
  deviceHeight: number;
}

// `interactive` gates click/keyboard forwarding — false while the agent is
// actively RUNNING, so a human click doesn't land in the middle of the
// agent's own click/fill sequence and desync selectors from what's on
// screen. True during a paused takeover (WAITING_FOR_CONFIRMATION) or any
// time the run isn't actively driving, so "just look" always works but
// "drive" only works when nothing else is.
export function BrowserTakeoverPanel({ sessionId, interactive }: { sessionId: string; interactive: boolean }) {
  const [frameUrl, setFrameUrl] = useState<string | null>(null);
  const [meta, setMeta] = useState<FrameMeta | null>(null);
  const [status, setStatus] = useState<"connecting" | "live" | "error">("connecting");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);
  const imgRef = useRef<HTMLImageElement>(null);

  useEffect(() => {
    const base = API_URL || window.location.origin;
    const wsUrl = base.replace(/^http/, "ws") + `/api/browser/ws?session=${sessionId}`;
    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;
    setErrorMessage(null);

    ws.onopen = () => {
      setErrorMessage(null);
      setStatus("live");
    };
    ws.onerror = () => setStatus("error");
    ws.onclose = () => setStatus("error");
    ws.onmessage = (evt) => {
      if (typeof evt.data !== "string") return;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(evt.data);
      } catch {
        return;
      }
      if (msg.type === "error") {
        setErrorMessage(typeof msg.error === "string" ? msg.error : null);
        setStatus("error");
        return;
      }
      if (msg.type === "frame" && typeof msg.data === "string") {
        setFrameUrl(`data:image/jpeg;base64,${msg.data}`);
        if (msg.metadata) setMeta(msg.metadata as FrameMeta);
      }
    };

    return () => ws.close();
  }, [sessionId]);

  function send(payload: Record<string, unknown>) {
    if (wsRef.current?.readyState === WebSocket.OPEN) wsRef.current.send(JSON.stringify(payload));
  }

  // Maps a click on the (possibly CSS-scaled) <img> to device pixel
  // coordinates in the live page, using the last frame's reported size.
  function toDeviceCoords(e: React.MouseEvent<HTMLImageElement>): { x: number; y: number } | null {
    const img = imgRef.current;
    if (!img || !meta) return null;
    const rect = img.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * meta.deviceWidth;
    const y = ((e.clientY - rect.top) / rect.height) * meta.deviceHeight;
    return { x: Math.round(x), y: Math.round(y) };
  }

  function handleClick(e: React.MouseEvent<HTMLImageElement>) {
    if (!interactive) return;
    const coords = toDeviceCoords(e);
    if (!coords) return;
    send({ type: "input_mouse", eventType: "mousePressed", button: "left", clickCount: 1, ...coords });
    send({ type: "input_mouse", eventType: "mouseReleased", button: "left", clickCount: 1, ...coords });
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    if (!interactive) return;
    // Esc releases keyboard capture instead of forwarding it — otherwise
    // there'd be no way to tab away from the panel once focused, since every
    // other key is intentionally captured (that's the point of the lock).
    if (e.key === "Escape") {
      (e.target as HTMLElement).blur();
      return;
    }
    e.preventDefault();
    send({ type: "input_keyboard", eventType: "keyDown", key: e.key, text: e.key.length === 1 ? e.key : "" });
    send({ type: "input_keyboard", eventType: "keyUp", key: e.key, text: e.key.length === 1 ? e.key : "" });
  }

  return (
    <div className="mb-3 flex flex-col gap-2 rounded-md border border-border p-3">
      <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
        {status === "connecting" && "Connecting to the browser…"}
        {status === "live" && !interactive && "View only — the agent is actively driving this browser right now."}
        {status === "live" && interactive && focused && (
          <>
            <Lock className="size-3.5 shrink-0" />
            Keyboard captured — typing goes to the page. Press Esc to release.
          </>
        )}
        {status === "live" && interactive && !focused && "Click into the page below to click/type into it."}
        {status === "error" && (errorMessage ?? "Live view disconnected.")}
      </div>
      {frameUrl && (
        <div
          tabIndex={interactive ? 0 : -1}
          onKeyDown={handleKeyDown}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          className={cn(
            "relative outline-none rounded",
            interactive && focused && "ring-2 ring-primary",
            interactive && !focused && "ring-1 ring-border"
          )}
        >
          <img
            ref={imgRef}
            src={frameUrl}
            onClick={handleClick}
            alt="Live browser view"
            className={cn("w-full rounded border border-border", interactive ? "cursor-pointer" : "cursor-default")}
          />
          {interactive && !focused && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded bg-background/40">
              <span className="rounded bg-background px-2 py-1 text-xs font-medium shadow">Click to interact</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
