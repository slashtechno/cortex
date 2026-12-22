// The API: the Host and Origin checks, the session gate, then the route groups.
import { compress } from "hono/compress";
import { LINK_PATH } from "@cortex/shared";
import { MIMEType } from "node:util";
import { bodyLimit } from "hono/body-limit";
import { Hono } from "hono";
import { isIP } from "node:net";
import { underIpDns } from "../apps/hosts.ts";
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
import { homeRoutes } from "./home.ts";
import { scheduleRoutes } from "./schedules.ts";
import { memoryRoutes } from "./memory.ts";
import { searchRoutes } from "./search.ts";
import { skillRoutes } from "./skills.ts";
import { pushRoutes } from "./push.ts";
import { timeZoneRoutes } from "./timezone.ts";
import { appRoutes } from "./apps.ts";
import { accessRoutes } from "./access.ts";
import { storageRoutes } from "./storage.ts";
import { aboutRoutes } from "./about.ts";
import { browserRoutes } from "./browser.ts";
import { linkRoutes } from "./link.ts";

export type { ApiDeps } from "./deps.ts";
export { PUBLIC_ROUTES } from "./auth.ts";
export { adminRoutes } from "./admin.ts";
export { proxyCheck } from "./peer.ts";

/**
 * Whether Cortex answers at a Host header. DNS rebinding sends a foreign hostname to a loopback address, so every request must name a host Cortex serves.
 * Never a name under sslip.io: those are ports' in the box.
 */
export const servesHost = (o: Pick<ApiDeps, "hosts" | "apps" | "access">) => (host: string | undefined | null) => {
  if (!host || !URL.canParse(`http://${host}`)) return false;
  const name = new URL(`http://${host}`).hostname.toLowerCase();
  // DNS rebinding needs a name, so an IP address (a LAN, tailnet or VPS address) is safe to answer.
  return !underIpDns(name) && (o.hosts.has(name) || isIP(name.replace(/^\[|\]$/g, "")) !== 0 || name === o.access.tailnetHost());
};

const isJson = (type: string) => {
  try {
    return new MIMEType(type).essence === "application/json";
  } catch {
    return false;
  }
};

export function createApi(o: ApiDeps) {
  const app = new Hono().basePath("/api");

  app.onError((err, c) => c.json({ error: err.message }, 500));
  // JSON only: a raw file may answer a byte range, and the stream must not wait on a compressor.
  app.use(compress({ contentTypeFilter: isJson }));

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
    if (!allowed(c.req.header("host"))) return c.json({ error: "Unknown host" }, 421);
    const origin = c.req.header("origin");
    if (c.req.method !== "GET" && origin && !sameOrigin(origin, c.req.header("host"))) return c.json({ error: "Cross-origin request refused" }, 403);
    // The link proves itself with its own key and never reads a cookie, so only a web page has no business there.
    if (c.req.path === LINK_PATH) return /^https?:/.test(origin ?? "") ? c.json({ error: "Cross-origin request refused" }, 403) : next();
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
  app.route("/", homeRoutes(o));
  app.route("/", scheduleRoutes(o));
  app.route("/", memoryRoutes(o));
  app.route("/", searchRoutes(o));
  app.route("/", skillRoutes(o));
  app.route("/", pushRoutes(o, auth.device));
  app.route("/", timeZoneRoutes(o));
  app.route("/", appRoutes(o));
  app.route("/", accessRoutes(o));
  app.route("/", storageRoutes(o));
  app.route("/", aboutRoutes(o));
  app.route("/", browserRoutes(o));
  app.route("/", linkRoutes(o));
  return app;
}
