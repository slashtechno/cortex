import type { MiddlewareHandler } from "hono";

// Browsers skip the same-origin policy on the WebSocket handshake, so any page could open the
// socket with the visitor's cookie. Allows the same host (production, behind the proxy) or the
// dev web origin (cross-origin in dev).
export const wsOriginGuard: MiddlewareHandler = async (c, next) => {
  const origin = c.req.header("origin");
  const host = c.req.header("host");
  if (!origin || !host) return c.text("origin not allowed", 403);
  let originHost: string;
  try {
    originHost = new URL(origin).host;
  } catch {
    return c.text("origin not allowed", 403);
  }
  const devOrigin = process.env.WEB_ORIGIN ?? "http://localhost:5173";
  if (originHost !== host && origin !== devOrigin) return c.text("origin not allowed", 403);
  await next();
};
