// Apps: the gateway's forward_auth and code exchange on app hosts, the sign-in an app host sends a browser to, and the list, mark and lifecycle routes for the UI.
import { Hono, type Context } from "hono";
import { setCookie } from "hono/cookie";
import { z } from "zod";
import { APP_COOKIE, cortexAddress, parseHost, safeNext } from "../apps/index.ts";
import { APP_NAME, AppRefused } from "../jobs/index.ts";
import type { ApiDeps } from "./deps.ts";
import { body } from "./body.ts";
import { requestProto } from "./peer.ts";

/** Routes the gateway calls with an app's Host; they skip the Cortex host check and the session. */
export const APP_HOST_ROUTES = new Set(["/api/apps/auth", "/api/apps/exchange"]);
/** Where an app's host sends a browser that has no cookie for it, on Cortex's own address. */
export const OPEN_ROUTE = "/api/apps/open";

const Mark = z.object({ name: z.string().min(1).max(40), port: z.number().int() });

/** A plain page; `html` is trusted markup, so escape anything a request supplied. */
const page = (title: string, html: string) =>
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><body style="font:16px/1.5 system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1.5rem;color:#333"><h1 style="font-size:20px">${title}</h1><p>${html}</p></body>`;

// Nothing about an app sign-in may be cached or leak its code through a Referer.
const PRIVATE = { "cache-control": "no-store", "referrer-policy": "no-referrer" };

const openPath = (name: string, next: string) => `${OPEN_ROUTE}?app=${name}&next=${encodeURIComponent(next)}`;

/** The address this browser uses for Cortex, with the protocol only a trusted proxy may report. */
export async function addressOf(c: Context, o: ApiDeps) {
  return cortexAddress(c.req.header("host") ?? "", await requestProto(c, o.proxy));
}

export function appGatewayRoutes(o: ApiDeps) {
  const app = new Hono();

  // The forward_auth contract: Host, Cookie and the original method and URI in; 200 with X-Upstream and the app's own cookies,
  // 302 to Cortex for a browser with no cookie for this app, 401, or 503 for a stopped app.
  app.get("/apps/auth", async (c) => {
    const host = c.req.header("host");
    const a = o.apps.authorize(host, c.req.header("cookie"));
    if (a.status === 200) return c.body(null, 200, { "x-upstream": a.upstream, "x-app-cookie": a.cookie, "cache-control": "no-store" });
    if (a.status === 401 && a.reason === "unknown") {
      const shown = Bun.escapeHTML(parseHost(host)?.host ?? "this name");
      return c.html(
        page(
          "No app at this address",
          `No app is named for <code>${shown}</code>. If this is the address of Cortex itself, add <code>${shown}</code> to <code>CORTEX_HOSTS</code> in the <code>.env</code> file beside <code>compose.yml</code>, then run <code>docker compose up -d</code>.`,
        ),
        401,
        PRIVATE,
      );
    }
    const cortex = o.apps.cortexUrl(host, await requestProto(c, o.proxy));
    if (a.status === 503) {
      const activity = cortex ? `<a href="${Bun.escapeHTML(`${cortex}/activity#${a.id}`)}">Activity in Cortex</a>` : "Activity in Cortex";
      return c.html(page("This app is stopped", `Start it again from ${activity}.`), 503, PRIVATE);
    }
    if (!cortex) return c.html(page("Cortex's address is not known", "Add the name Cortex is served at to <code>CORTEX_HOSTS</code>, first in the list, so this app can sign in there."), 401, PRIVATE);
    // Only a page load can follow a redirect to another site and come back.
    const method = c.req.header("x-forwarded-method") ?? "GET";
    if (method !== "GET" && method !== "HEAD") return c.html(page("Signed out of this app", "Reload the page to sign in again."), 401, PRIVATE);
    return c.body(null, 302, { ...PRIVATE, location: `${cortex}${openPath(a.name, safeNext(c.req.header("x-forwarded-uri")))}` });
  });

  // The return from Cortex: sets the app-only cookie on this host and redirects, so the code leaves the address bar.
  // A used or expired code sets nothing, and the plain address it lands on signs in through Cortex again.
  app.get("/apps/exchange", async (c) => {
    const got = o.apps.exchange(c.req.header("host"), c.req.query("code"));
    if (got) setCookie(c, APP_COOKIE, got.value, { httpOnly: true, sameSite: "Lax", path: "/", secure: (await requestProto(c, o.proxy)) === "https", maxAge: got.maxAge });
    return c.body(null, 302, { ...PRIVATE, location: safeNext(c.req.query("next")) });
  });

  return app;
}

export function appRoutes(o: ApiDeps, device: (c: Context) => unknown) {
  const app = new Hono();
  const refuse = (c: Context, e: unknown) => {
    if (e instanceof AppRefused) return c.json({ error: e.message }, 400);
    throw e;
  };
  const missing = (c: Context) => c.json({ error: "No such app" }, 404);

  app.get("/apps", async (c) => c.json(await o.apps.list(await addressOf(c, o))));

  // Cortex's half of an app sign-in: a signed-in browser goes back to the app with a single-use code, any other signs in first.
  app.get("/apps/open", async (c) => {
    const name = c.req.query("app") ?? "";
    const next = safeNext(c.req.query("next"));
    const none = () => c.html(page("No such app", 'Apps are listed in <a href="/activity">Activity</a>.'), 404, PRIVATE);
    if (!APP_NAME.test(name)) return none();
    if (!device(c)) return c.body(null, 302, { ...PRIVATE, location: `/login?next=${encodeURIComponent(openPath(name, next))}` });
    const cortex = await addressOf(c, o);
    const g = cortex ? o.apps.grant(name, cortex, next) : { refused: "no-address" as const };
    if ("url" in g) return c.body(null, 302, { ...PRIVATE, location: g.url });
    if (g.refused === "unknown") return none();
    return c.html(page("No app address from here", 'Cortex is open at a domain name, so apps need an app URL pattern. Set one in <a href="/settings/access">Settings, Access</a>.'), 409, PRIVATE);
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
