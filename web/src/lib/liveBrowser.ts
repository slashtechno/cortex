// The live browser view's connection: frames drawn on a canvas and acked once shown, tabs, who has control, and a reconnect after a drop.
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { STORED, readStored, writeStored } from "./stored.ts";
import { isBrowserTool } from "@cortex/shared";
import type { FrameMeta, LiveClientMessage, LivePage, LiveControl, LiveServerMessage, LiveTab, ToolItem } from "@cortex/shared";

/** A browser step that waits for the user to take over and hand back. */
export const isHandover = (i: Pick<ToolItem, "tool" | "args">) => isBrowserTool(i.tool) && i.args.action === "handover";

/** This tab's id for a task's browser, kept for the session so a reload or going back keeps its control. */
function viewerId(taskId: string): string {
  const key = STORED.viewer(taskId);
  const id = readStored(key) || crypto.randomUUID();
  writeStored(key, id);
  return id;
}

type LiveState = { open: boolean; last: LivePage | null; control: LiveControl; watching?: string | undefined };

export function useLiveBrowser(taskId: string, canvas: RefObject<HTMLCanvasElement | null>) {
  const [link, setLink] = useState<"connecting" | "live" | "lost">("connecting");
  const [state, setState] = useState<LiveState | null>(null);
  const [tabs, setTabs] = useState<LiveTab[]>([]);
  const [error, setError] = useState<string | null>(null);
  // The frame's page size, read by pointer handlers between renders; `size` is the same for layout.
  const meta = useRef<FrameMeta | null>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const ws = useRef<WebSocket | null>(null);

  const send = useCallback((m: LiveClientMessage) => {
    if (ws.current?.readyState === WebSocket.OPEN) ws.current.send(JSON.stringify(m));
  }, []);

  useEffect(() => {
    const viewer = viewerId(taskId);
    let closed = false;
    let retry = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let drawn = -1;

    async function draw(s: WebSocket, m: Extract<LiveServerMessage, { type: "frame" }>) {
      const bytes = Uint8Array.from(atob(m.data), (c) => c.charCodeAt(0));
      const image = await createImageBitmap(new Blob([bytes], { type: "image/jpeg" })).catch(() => null);
      // Acked once shown, so a slow device is sent the newest page rather than a backlog.
      if (s.readyState === WebSocket.OPEN) s.send(JSON.stringify({ type: "ack", seq: m.seq }));
      const c = canvas.current;
      if (!image || !c || m.seq < drawn) return image?.close();
      drawn = m.seq;
      c.width = image.width;
      c.height = image.height;
      c.getContext("2d")?.drawImage(image, 0, 0);
      image.close();
      meta.current = m.metadata;
      setSize((p) => (p?.width === m.metadata.deviceWidth && p.height === m.metadata.deviceHeight ? p : { width: m.metadata.deviceWidth, height: m.metadata.deviceHeight }));
    }

    function open() {
      const s = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/tasks/${taskId}/browser?viewer=${viewer}`);
      ws.current = s;
      s.onopen = () => {
        retry = 0;
        setLink("live");
      };
      s.onmessage = (e) => {
        const m = JSON.parse(String(e.data)) as LiveServerMessage;
        if (m.type === "frame") void draw(s, m);
        else if (m.type === "tabs") setTabs(m.tabs);
        else if (m.type === "error") setError(m.message);
        else if (m.type === "state") {
          setState({ open: m.open, last: m.last, control: m.control, watching: m.watching });
          if (!m.open) {
            meta.current = null;
            setSize(null);
            setTabs([]);
          }
        }
      };
      s.onclose = () => {
        if (closed) return;
        setLink("lost");
        timer = setTimeout(open, Math.min(10_000, 500 * 2 ** retry++));
      };
    }
    open();
    return () => {
      closed = true;
      clearTimeout(timer);
      ws.current?.close();
      ws.current = null;
    };
  }, [taskId, canvas]);

  return { link, state, tabs, error, clearError: () => setError(null), meta, size, send };
}
