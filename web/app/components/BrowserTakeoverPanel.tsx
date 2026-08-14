// Live view + remote control for browser_request_takeover. Connects to
// routes/browserWs.ts (cookie-authenticated, same-origin), which proxies
// agent-browser's own stream protocol (see agent-browser's
// references/streaming.md): the server pushes base64-JPEG `frame` messages,
// and this sends `input_mouse`/`input_keyboard` back to drive the page —
// works for both browser modes (real or this session's isolated Chromium),
// since browserModeFor decides which one server-side.
import { useEffect, useRef, useState } from "react";

const API_URL = import.meta.env.VITE_API_URL ?? "";

interface FrameMeta {
  deviceWidth: number;
  deviceHeight: number;
}

export function BrowserTakeoverPanel({ sessionId }: { sessionId: string }) {
  const [frameUrl, setFrameUrl] = useState<string | null>(null);
  const [meta, setMeta] = useState<FrameMeta | null>(null);
  const [status, setStatus] = useState<"connecting" | "live" | "error">("connecting");
  const wsRef = useRef<WebSocket | null>(null);
  const imgRef = useRef<HTMLImageElement>(null);

  useEffect(() => {
    const base = API_URL || window.location.origin;
    const wsUrl = base.replace(/^http/, "ws") + `/api/browser/ws?session=${sessionId}`;
    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    ws.onopen = () => setStatus("live");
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
    const coords = toDeviceCoords(e);
    if (!coords) return;
    send({ type: "input_mouse", eventType: "mousePressed", button: "left", clickCount: 1, ...coords });
    send({ type: "input_mouse", eventType: "mouseReleased", button: "left", clickCount: 1, ...coords });
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    e.preventDefault();
    send({ type: "input_keyboard", eventType: "keyDown", key: e.key, text: e.key.length === 1 ? e.key : "" });
    send({ type: "input_keyboard", eventType: "keyUp", key: e.key, text: e.key.length === 1 ? e.key : "" });
  }

  return (
    <div className="mb-3 flex flex-col gap-2 rounded-md border border-border p-3">
      <div className="text-sm text-muted-foreground">
        {status === "connecting" && "Connecting to the browser…"}
        {status === "live" && "Click into the page below, then type. Real-browser sessions can also just switch to their own browser window."}
        {status === "error" && "Live view unavailable — check it's still enabled from the browser toggle above."}
      </div>
      {frameUrl && (
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
        <div tabIndex={0} onKeyDown={handleKeyDown} className="outline-none focus:ring-2 focus:ring-primary">
          <img
            ref={imgRef}
            src={frameUrl}
            onClick={handleClick}
            alt="Live browser view"
            className="w-full cursor-pointer rounded border border-border"
          />
        </div>
      )}
    </div>
  );
}
