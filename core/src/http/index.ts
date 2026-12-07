// The API: the Host and Origin checks, the session gate, then the route groups.
import { bodyLimit } from "hono/body-limit";
import { Hono } from "hono";
import { isIP } from "node:net";
import type { ApiDeps } from "./deps.ts";
import { authRoutes } from "./auth.ts";
import { healthRoutes } from "./health.ts";
import { taskRoutes } from "./tasks.ts";
import { streamRoutes } from "./stream.ts";
import { projectRoutes } from "./projects.ts";
import { jobRoutes } from "./jobs.ts";
import { fileRoutes } from "./files.ts";
import { settingsRoutes } from "./settings.ts";
import { modelRoutes } from "./models.ts";
import { secretRoutes } from "./secrets.ts";
import { ruleRoutes } from "./rules.ts";
import { connectionRoutes } from "./connections.ts";
import { stagedRoutes } from "./staged.ts";
import { homeRoutes } from "./home.ts";
import { scheduleRoutes } from "./schedules.ts";
import { memoryRoutes } from "./memory.ts";
import { skillRoutes } from "./skills.ts";
import { pushRoutes } from "./push.ts";
import { appRoutes } from "./apps.ts";
import { accessRoutes } from "./access.ts";
import { storageRoutes } from "./storage.ts";
import { aboutRoutes } from "./about.ts";
import { browserRoutes } from "./browser.ts";

export type { ApiDeps } from "./deps.ts";
export { PUBLIC_ROUTES } from "./auth.ts";
export { adminRoutes } from "./admin.ts";
export { localPeers, proxyCheck } from "./peer.ts";

/** Whether a name is under the app URL pattern or is one of Cortex's own names: 204 or 404. `?domain=` names it, as an on-demand TLS front asks; else the Host header. */
export const PATTERN_HOST_ROUTE = "/api/apps/host";

/** Names always served that no certificate is issued for. */
export const LOCAL_NAMES = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

/**
 * Whether Cortex answers at a Host header. DNS rebinding sends a foreign hostname to a loopback address, so every request must name a host Cortex serves.
 * Never a name under the IP DNS domain (sslip.io unless CORTEX_IP_DNS says otherwise): those are ports' in the box.
 */
export const servesHost = (o: Pick<ApiDeps, "hosts" | "apps" | "access">) => (host: string | undefined | null) => {
  if (!host || !URL.canParse(`http://${host}`)) return false;
  const name = new URL(`http://${host}`).hostname.toLowerCase();
  // DNS rebinding needs a name, so an IP address (a LAN, tailnet or VPS address) is safe to answer.
  return !o.apps.underIpDns(name) && (o.hosts.has(name) || isIP(name.replace(/^\[|\]$/g, "")) !== 0 || name === o.access.tailnetHost());
};

export function createApi(o: ApiDeps) {
  const app = new Hono().basePath("/api");

  app.onError((err, c) => c.json({ error: err.message }, 500));

  // A state-changing request must also come from an origin Cortex serves.
  const allowed = servesHost(o);
  // Any IP address is a host, but only the one this request names is an origin: another address's page may not post here.
  const sameOrigin = (origin: string, host: string | undefined) => {
    if (!URL.canParse(origin)) return false;
    const h = new URL(origin).host;
    const ip = isIP(new URL(origin).hostname.replace(/^\[|\]$/g, "")) !== 0;
    return ip ? h === host?.toLowerCase() : allowed(h);
  };
  app.use(async (c, next) => {
    if (c.req.path === PATTERN_HOST_ROUTE) {
      const name = c.req.query("domain") ?? c.req.header("host");
      const own = !!name && o.hosts.has(name.toLowerCase()) && !LOCAL_NAMES.has(name.toLowerCase());
      return own || o.apps.underPattern(name) ? c.body(null, 204) : c.text("Nothing is served at this address.", 404);
    }
    // A platform's health check may name a host of its own.
    if (c.req.path === "/api/health/live" && c.req.method === "GET") return next();
    if (!allowed(c.req.header("host"))) return c.json({ error: "Unknown host" }, 421);
    const origin = c.req.header("origin");
    if (c.req.method !== "GET" && origin && !sameOrigin(origin, c.req.header("host"))) return c.json({ error: "Cross-origin request refused" }, 403);
    // A browser sends cookies with a WebSocket handshake from any page, so an upgrade must name Cortex's own origin.
    if (c.req.header("upgrade")?.toLowerCase() === "websocket" && !(origin && sameOrigin(origin, c.req.header("host")))) return c.json({ error: "Cross-origin request refused" }, 403);
    await next();
  });

  // Only an upload may be large; it streams through, everything else is parsed in memory.
  const small = bodyLimit({ maxSize: 8 * 1024 * 1024, onError: (c) => c.json({ error: "The request is too large." }, 413) });
  app.use((c, next) => (c.req.method === "PUT" && c.req.path.endsWith("/files/raw") ? next() : small(c, next)));

  const auth = authRoutes(o);
  app.use(auth.requireSession);
  app.route("/", healthRoutes(o));
  app.route("/", auth.app);
  app.route("/", taskRoutes(o));
  app.route("/", streamRoutes(o));
  app.route("/", projectRoutes(o));
  app.route("/", jobRoutes(o));
  app.route("/", fileRoutes(o));
  app.route("/", settingsRoutes(o));
  app.route("/", modelRoutes(o));
  app.route("/", secretRoutes(o));
  app.route("/", ruleRoutes(o));
  app.route("/", connectionRoutes(o));
  app.route("/", stagedRoutes(o));
  app.route("/", homeRoutes(o, auth.device));
  app.route("/", scheduleRoutes(o));
  app.route("/", memoryRoutes(o));
  app.route("/", skillRoutes(o));
  app.route("/", pushRoutes(o, auth.device));
  app.route("/", appRoutes(o));
  app.route("/", accessRoutes(o));
  app.route("/", storageRoutes(o));
  app.route("/", aboutRoutes(o));
  app.route("/", browserRoutes(o));
  return app;
}
