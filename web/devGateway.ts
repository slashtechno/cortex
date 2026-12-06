// Development stand-in for the gateway (web/Caddyfile): the app's CSP, and the app route's forward_auth and sign-in exchange through core, then a proxy to the app's port on this machine.
import { request, type IncomingHttpHeaders, type IncomingMessage, type ServerResponse } from "node:http";
import type { Plugin } from "vite";
import { DEV_CSP } from "./csp.ts";

const isApp = (host: string) => /\.(localhost|sslip\.io)$/.test(host.replace(/:\d+$/, "").toLowerCase());

type Answer = { status: number; headers: IncomingHttpHeaders; body: Buffer };

/** A GET to core keeping the app's Host, which fetch would replace. */
function coreGet(core: URL, path: string, headers: Record<string, string>): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const r = request({ hostname: core.hostname, port: core.port, path, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 502, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    r.on("error", reject);
    r.end();
  });
}

const pass = (res: ServerResponse, a: Answer) => {
  res.writeHead(a.status, a.headers);
  res.end(a.body);
};

export function devGateway(coreUrl = "http://127.0.0.1:8792"): Plugin {
  const core = new URL(coreUrl);
  return {
    name: "cortex-dev-gateway",
    configureServer(server) {
      server.middlewares.use(async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
        const host = req.headers.host ?? "";
        const url = req.url ?? "/";
        if (!isApp(host)) {
          if (!url.startsWith("/api/")) res.setHeader("Content-Security-Policy", DEV_CSP);
          return next();
        }
        try {
          const headers = { host, cookie: req.headers.cookie ?? "" };
          if (url.startsWith("/__cortex/")) return pass(res, await coreGet(core, `/api/apps/exchange${url.includes("?") ? url.slice(url.indexOf("?")) : ""}`, headers));
          const auth = await coreGet(core, "/api/apps/auth", { ...headers, "x-forwarded-method": req.method ?? "GET", "x-forwarded-uri": url });
          if (auth.status !== 200) return pass(res, auth);
          const [hostname, port] = String(auth.headers["x-upstream"] ?? "").split(":");
          const fwd = { ...req.headers };
          delete fwd.cookie;
          const appCookie = auth.headers["x-app-cookie"];
          if (appCookie) fwd.cookie = String(appCookie);
          const up = request({ hostname, port: Number(port), method: req.method, path: url, headers: fwd }, (r) => {
            res.writeHead(r.statusCode ?? 502, r.headers);
            r.pipe(res);
          });
          up.on("error", (e) => {
            res.statusCode = 502;
            res.end(`The app did not answer: ${e.message}`);
          });
          req.pipe(up);
        } catch (e) {
          res.statusCode = 502;
          res.end(`Core did not answer: ${e instanceof Error ? e.message : e}`);
        }
      });
    },
  };
}
