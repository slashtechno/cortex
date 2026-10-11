// Live view and remote control for the agent's browser: routes/browserWs.ts pushes base64-JPEG
// `frame` messages and accepts `input_mouse`/`input_keyboard` back, for both the isolated and
// the real browser.
import { useEffect, useRef, useState } from "react";
import { ExternalLink, Lock } from "lucide-react";
import { wsUrl } from "../../lib/api.ts";
import { cn } from "../../lib/cn.ts";
import { useWebSocketStatus } from "../../lib/useWebSocketStatus.ts";
import { IconButton } from "../../components/IconButton.tsx";
import { openBrowserWindow } from "./browser.ts";

interface FrameMeta {
  deviceWidth: number;
  deviceHeight: number;
}

// The page is sized by height so it fits without scrolling: a strip above the chat, or most of a window of its own.
const FRAME_HEIGHT = { strip: "max-h-[32vh]", window: "max-h-[calc(100dvh-7rem)]" } as const;

// `interactive` gates click/keyboard forwarding: false while the agent is driving, so a human
// click cannot land in the middle of its click/fill sequence.
export function BrowserTakeoverPanel({
  sessionId,
  interactive,
  size = "strip",
}: {
  sessionId: string;
  interactive: boolean;
  size?: keyof typeof FRAME_HEIGHT;
}) {
  const [frameUrl, setFrameUrl] = useState<string | null>(null);
  const [meta, setMeta] = useState<FrameMeta | null>(null);
  const [focused, setFocused] = useState(false);
  const imgRef = useRef<HTMLImageElement>(null);

  useEffect(() => {
    setFrameUrl(null);
    setMeta(null);
  }, [sessionId]);

  const {
    status,
    errorMessage,
    send: sendRaw,
  } = useWebSocketStatus(wsUrl(`/api/browser/ws?session=${sessionId}`), {
    onMessage(evt, fail) {
      if (typeof evt.data !== "string") return;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(evt.data);
      } catch {
        return;
      }
      if (msg.type === "error") {
        fail(typeof msg.error === "string" ? msg.error : null);
      } else if (msg.type === "frame" && typeof msg.data === "string") {
        setFrameUrl(`data:image/jpeg;base64,${msg.data}`);
        if (msg.metadata) setMeta(msg.metadata as FrameMeta);
      }
    },
  });

  function send(payload: Record<string, unknown>) {
    sendRaw(JSON.stringify(payload));
  }

  // Maps a click on the (possibly CSS-scaled) image to device pixels using the last frame's size.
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
    // Esc is not forwarded: it is the only way to release the keyboard capture.
    if (e.key === "Escape") {
      (e.target as HTMLElement).blur();
      return;
    }
    e.preventDefault();
    send({ type: "input_keyboard", eventType: "keyDown", key: e.key, text: e.key.length === 1 ? e.key : "" });
    send({ type: "input_keyboard", eventType: "keyUp", key: e.key, text: e.key.length === 1 ? e.key : "" });
  }

  return (
    <div className="flex flex-col gap-2 rounded-md border border-border p-3">
      <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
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
        {size === "strip" && (
          <IconButton label="Open in a new window" className="hover:bg-muted hover:text-foreground" onClick={() => openBrowserWindow(sessionId)}>
            <ExternalLink className="size-4" />
          </IconButton>
        )}
      </div>
      {frameUrl && (
        <div
          tabIndex={interactive ? 0 : -1}
          onKeyDown={handleKeyDown}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          className={cn(
            "relative mx-auto w-fit max-w-full rounded outline-none",
            interactive && focused && "ring-2 ring-primary",
            interactive && !focused && "ring-1 ring-border"
          )}
        >
          <img
            ref={imgRef}
            src={frameUrl}
            onClick={handleClick}
            alt="Live browser view"
            className={cn("block h-auto w-auto max-w-full rounded border border-border", FRAME_HEIGHT[size], interactive ? "cursor-pointer" : "cursor-default")}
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
