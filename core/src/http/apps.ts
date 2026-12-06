// Apps: the gateway's forward_auth and token exchange on app hosts, and the list, open, mark and lifecycle routes for the UI.
import { Hono, type Context } from "hono";
import { setCookie } from "hono/cookie";
import { z } from "zod";
import { cortexAddress, parseHost, safeNext } from "../apps/index.ts";
import { AppRefused } from "../jobs/index.ts";
import type { ApiDeps } from "./deps.ts";
import { body } from "./body.ts";
import { requestProto } from "./peer.ts";

/** Routes the gateway calls with an app's Host; they skip the Cortex host check and the session. */
export const APP_HOST_ROUTES = new Set(["/api/apps/auth", "/api/apps/exchange"]);

const Mark = z.object({ name: z.string().min(1).max(40), port: z.number().int() });

const page = (title: string, text: string) =>
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><body style="font:16px/1.5 system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1.5rem;color:#333"><h1 style="font-size:20px">${title}</h1><p>${text}</p></body>`;

// Nothing about an app sign-in may be cached or leak its token through a Referer.
const PRIVATE = { "cache-control": "no-store", "referrer-policy": "no-referrer" };

/** The address this browser uses for Cortex, with the protocol only a trusted proxy may report. */
export async function addressOf(c: Context, o: ApiDeps) {
  return cortexAddress(c.req.header("host") ?? "", await requestProto(c, o.proxy));
}

export function appGatewayRoutes(o: ApiDeps) {
  const app = new Hono();

  // The forward_auth contract: Host and Cookie in; 200 with X-Upstream and the app's own cookies, 401, or 503 for a stopped app.
  app.get("/apps/auth", (c) => {
    const a = o.apps.authorize(c.req.header("host"), c.req.header("cookie"));
    if (a.status === 200) return c.body(null, 200, { "x-upstream": a.upstream, "x-app-cookie": a.cookie, "cache-control": "no-store" });
    if (a.status === 503) return c.html(page("This app is stopped", "Start it again from Activity in Cortex."), 503, PRIVATE);
    if (a.reason === "unknown" && parseHost(c.req.header("host"))?.host.endsWith(".ts.net"))
      return c.html(page("No app at this address", "No app has this port. Open apps from Activity in Cortex."), 401, PRIVATE);
    if (a.reason === "unknown") {
      const host = Bun.escapeHTML(parseHost(c.req.header("host"))?.host ?? "this name");
      return c.html(
        page(
          "No app at this address",
          `No app is named for <code>${host}</code>. If this is the address of Cortex itself, add <code>${host}</code> to <code>CORTEX_HOSTS</code> in the <code>.env</code> file beside <code>compose.yml</code>, then run <code>docker compose up -d</code>. Apps open from Activity in Cortex.`,
        ),
        401,
        PRIVATE,
      );
    }
    return c.html(page("Open this app from Cortex", "This address belongs to an app. Open it from Activity in Cortex, which signs this browser in to it."), 401, PRIVATE);
  });

  // The one-time link from Open: sets the app-only cookie on this host and redirects so the token leaves the address bar.
  app.get("/apps/exchange", async (c) => {
    const got = o.apps.exchange(c.req.header("host"), c.req.query("token"));
    if (!got) return c.html(page("This link has expired", "Each link opens the app once. Open the app again from Activity in Cortex."), 401, PRIVATE);
    setCookie(c, got.name, got.value, { httpOnly: true, sameSite: "Lax", path: "/", secure: (await requestProto(c, o.proxy)) === "https", maxAge: got.maxAge });
    return c.body(null, 302, { ...PRIVATE, location: safeNext(c.req.query("next")) });
  });

  return app;
}

export function appRoutes(o: ApiDeps) {
  const app = new Hono();
  const refuse = (c: Context, e: unknown) => {
    if (e instanceof AppRefused) return c.json({ error: e.message }, 400);
    throw e;
  };
  const missing = (c: Context) => c.json({ error: "No such app" }, 404);

  app.get("/apps", async (c) => c.json(await o.apps.list(await addressOf(c, o))));

  app.post("/apps/:id/open", async (c) => {
    const cortex = await addressOf(c, o);
    if (!o.store.job(c.req.param("id"))?.keep) return missing(c);
    const url = cortex && o.apps.open(c.req.param("id"), cortex);
    if (!url && cortex?.host === o.access.tailnetHost()) return c.json({ error: "The Tailscale apps sidecar is not serving yet. Settings, Access shows its state." }, 409);
    if (!url) return c.json({ error: "Cortex is open at a domain name, so apps need an app URL pattern. Set one in Settings, Access." }, 409);
    return c.json({ url });
  });

  // "Open as app" on a running job's port in Activity.
  app.post("/jobs/:id/app", async (c) => {
    const b = await body(c, Mark);
    if (b instanceof Response) return b;
    if (!o.store.job(c.req.param("id"))) return c.json({ error: "No such job" }, 404);
    try {
      o.jobs.keep(c.req.param("id"), b);
    } catch (e) {
      return refuse(c, e);
    }
    return c.json(await o.apps.list(await addressOf(c, o)));
  });

  app.post("/apps/:id/start", async (c) => {
    try {
      return (await o.jobs.startApp(c.req.param("id"))) ? c.json(await o.apps.list(await addressOf(c, o))) : missing(c);
    } catch (e) {
      return c.json({ error: `The app could not start: ${e instanceof Error ? e.message : e}` }, 502);
    }
  });

  app.post("/apps/:id/stop", async (c) => {
    if (!o.store.job(c.req.param("id"))?.keep) return missing(c);
    await o.jobs.stop(c.req.param("id"), "user");
    return c.json(await o.apps.list(await addressOf(c, o)));
  });

  app.post("/apps/:id/extend", async (c) => (o.jobs.extendApp(c.req.param("id")) ? c.json(await o.apps.list(await addressOf(c, o))) : missing(c)));

  app.delete("/apps/:id", async (c) => ((await o.jobs.deleteApp(c.req.param("id"))) ? c.body(null, 204) : missing(c)));

  return app;
}
