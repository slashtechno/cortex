// The sockets that stay open to Cortex. What arrives on one can be anything, and must never end Cortex.
import { serve, upgradeWebSocket } from "@hono/node-server";
import type { Context, Hono } from "hono";
import { type WebSocket, WebSocketServer } from "ws";
import { loginOf } from "./auth/guard.ts";
import { userForToken } from "./auth/users.ts";

/** Answers requests, and lets a route turn one into a socket with the functions below. */
export const listen = (app: Hono, port: number, hostname: string, ready?: () => void) =>
  serve(
    {
      fetch: app.fetch,
      port,
      hostname,
      websocket: { server: new WebSocketServer({ noServer: true, maxPayload: 5_000_000 }) },
    },
    ready,
  );

/** Turns a request into a socket. */
export const openSocket = (c: Context, use: (opened: WebSocket) => void) =>
  c.req.header("upgrade")
    ? upgradeWebSocket(c, { onOpen: (_, { raw }) => use(raw as WebSocket) })
    : c.json({ error: "This address is only for a socket" }, 400);

/** The same for one of Cortex's own pages. It closes soon after its user signs out or is signed out. */
export function openPageSocket(c: Context, use: (page: WebSocket) => void) {
  // A page of another site can open one with the user's cookie, so its address must be ours.
  const origin = c.req.header("origin") ?? "";
  if (!URL.canParse(origin) || new URL(origin).host !== c.req.header("host"))
    return c.json({ error: "Only Cortex's own pages can do that" }, 403);
  const login = loginOf(c);
  return openSocket(c, (page) => {
    const timer = setInterval(() => userForToken(login, "login") || page.terminate(), 15_000);
    page.on("close", () => clearInterval(timer));
    use(page);
  });
}

/** Reads what arrives as JSON, and hangs up on a side that sends something else. */
export const onJson = <Message>(socket: WebSocket, use: (message: Message) => void) =>
  socket.on("message", (data) => {
    try {
      use(JSON.parse(String(data)));
    } catch {
      socket.terminate();
    }
  });
