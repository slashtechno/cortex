// Shows a page of Cortex the box's browser while an agent uses it. agent-browser, which runs it, sends out a picture
// whenever something changes: https://agent-browser.dev/streaming. Cortex passes those on and keeps none.
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";
import { WebSocket } from "ws";
import { userOfPage } from "../auth/guard.ts";
import { findSession } from "../sessions/store.ts";
import { acceptPage, onJson } from "../sockets.ts";
import { type LiveBox, openBox } from "./live.ts";

/** Handles /api/sessions/<id>/browser. The page gets pictures, and {address} when the browser goes elsewhere. */
export function answerWatch(request: IncomingMessage, socket: Duplex, head: Buffer) {
  const session = findSession(/^\/api\/sessions\/(\w+)\/browser\b/.exec(request.url ?? "")?.[1] ?? "");
  if (!session || userOfPage(request)?.id !== session.user_id) return socket.destroy();

  acceptPage(request, socket, head, async (page) => {
    try {
      const box = await openBox(session.user_id, session.box);
      while (page.readyState === page.OPEN) {
        await passOn(box, session.id, page);
        await sleep(1000); // the agent has not opened it yet, or has closed it and may open it again
      }
    } catch {
      page.close(1011); // the line to the box broke: the page tries again
    }
  });
}

async function passOn(box: LiveBox, sessionId: string, page: WebSocket) {
  const { out: port } = await box.run(
    `cat $XDG_RUNTIME_DIR/agent-browser/cortex-${sessionId}.stream 2>/dev/null`,
  );
  const line = port && (await box.connectTo(Number(port)).catch(() => undefined)); // the file can outlive the browser
  if (!line) return;
  const stream = new WebSocket("ws://127.0.0.1/?maxFps=10", { createConnection: () => line as never });
  page.on("close", () => stream.terminate());
  onJson<{ type: string; data: string; url: string }>(stream, (message) => {
    // A slow page skips pictures instead of falling behind.
    if (message.type === "frame" && page.bufferedAmount === 0) page.send(Buffer.from(message.data, "base64"));
    if (message.type === "url") page.send(JSON.stringify({ address: message.url }));
  });
  await new Promise<void>((resolve) => {
    stream.on("close", () => resolve());
    stream.on("error", () => resolve());
  });
}
