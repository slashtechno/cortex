import type { MiddlewareHandler } from "hono";

const devOrigin = () => process.env.WEB_ORIGIN ?? "http://localhost:5173";

// True when the page that sent the request is this site's own page (the same host, behind the proxy) or the dev web origin.
function fromOwnPage(origin: string | undefined, host: string | undefined): boolean {
  if (!origin || !host) return false;
  if (origin === devOrigin()) return true;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

// Browsers skip the same-origin policy on the WebSocket handshake, so any page could open the
// socket with the visitor's cookie.
export const wsOriginGuard: MiddlewareHandler = async (c, next) => {
  if (!fromOwnPage(c.req.header("origin"), c.req.header("host"))) return c.text("origin not allowed", 403);
  await next();
};

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

// Another page on the same tailnet domain counts as same-site, so SameSite=Lax still sends the login cookie with its requests.
// A browser says where a request came from in Sec-Fetch-Site; clients that send neither header are not browsers.
export const csrfGuard: MiddlewareHandler = async (c, next) => {
  if (SAFE_METHODS.has(c.req.method)) return next();
  const origin = c.req.header("origin");
  const site = c.req.header("sec-fetch-site");
  const fromBrowserPage = site ? site === "same-origin" || site === "none" || origin === devOrigin() : !origin || fromOwnPage(origin, c.req.header("host"));
  if (!fromBrowserPage) return c.text("origin not allowed", 403);
  await next();
};
