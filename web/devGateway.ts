// Development stand-in for the gateway (web/Caddyfile): the web app's CSP, and `p<port>.` hostnames proxied to that port on this machine without Cortex's session cookie.
import { request, type IncomingMessage, type ServerResponse } from "node:http";
import type { Plugin } from "vite";
import { DEV_CSP } from "./csp.ts";

const PORT_HOST = /^p([1-9]\d{0,4})\.(localhost|[0-9a-f-]+\.sslip\.io)(:\d+)?$/;
const CORTEX_COOKIE = /(^|;\s*)(__Host-)?cortex_session=[^;]*/g;

export function devGateway(): Plugin {
  return {
    name: "cortex-dev-gateway",
    configureServer(server) {
      server.middlewares.use((req: IncomingMessage, res: ServerResponse, next: () => void) => {
        const port = (req.headers.host ?? "").toLowerCase().match(PORT_HOST)?.[1];
        if (!port) {
          if (!req.url?.startsWith("/api/")) res.setHeader("Content-Security-Policy", DEV_CSP);
          return next();
        }
        const headers = { ...req.headers, cookie: (req.headers.cookie ?? "").replace(CORTEX_COOKIE, "").replace(/^;\s*/, "") };
        const up = request({ hostname: "127.0.0.1", port: Number(port), method: req.method, path: req.url, headers }, (r) => {
          res.writeHead(r.statusCode ?? 502, r.headers);
          r.pipe(res);
        });
        up.on("error", () => {
          res.statusCode = 502;
          res.end("Nothing answers on this port. Activity in Cortex lists the open ports.");
        });
        req.pipe(up);
      });
    },
  };
}
