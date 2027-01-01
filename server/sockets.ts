// The sockets that stay open to Cortex. What arrives on one can be anything, and must never end Cortex.
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { type WebSocket, WebSocketServer } from "ws";
import { userOfPage } from "./auth/guard.ts";

const sockets = new WebSocketServer({ noServer: true, maxPayload: 5_000_000 });

export const accept = (
  request: IncomingMessage,
  socket: Duplex,
  head: Buffer,
  use: (opened: WebSocket) => void,
) =>
  sockets.handleUpgrade(request, socket, head, (opened) => {
    opened.on("error", () => {}); // "close" follows
    use(opened);
  });

/** The same for one of Cortex's own pages. It closes soon after its user signs out or is signed out. */
export const acceptPage: typeof accept = (request, socket, head, use) =>
  accept(request, socket, head, (page) => {
    const timer = setInterval(() => userOfPage(request) || page.terminate(), 15_000);
    page.on("close", () => clearInterval(timer));
    use(page);
  });

/** Reads what arrives as JSON, and hangs up on a side that sends something else. */
export const onJson = <Message>(socket: WebSocket, use: (message: Message) => void) =>
  socket.on("message", (data) => {
    try {
      use(JSON.parse(String(data)));
    } catch {
      socket.terminate();
    }
  });
