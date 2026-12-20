// An app opens only for a browser signed in to Cortex. Never for a proxy's user header: app names are wildcards a sign-in proxy
// rarely guards, so a client could send that header itself.
// Cortex's own origin hands a signed-in browser a short ticket; the app's name turns it into a cookie of its own, which core strips before the box, so app code never holds it.
import { createHmac, timingSafeEqual } from "node:crypto";
import { parse } from "hono/utils/cookie";
import { DAY_MS } from "@cortex/shared";

export const APP_COOKIE = "cortex_app";
/** Where a ticket arrives on an app's name; never passed to the app. */
export const ENTER_PATH = "/.cortex/enter";
/** Where an app's name sends a browser without its cookie: Cortex's own origin, which checks the session. */
export const APP_SIGN_IN = "/api/auth/app";
// Long enough for three redirects on a slow phone, short enough that a copied link is useless.
const TICKET_MS = 30_000;

export type AppGate = ReturnType<typeof createAppGate>;

/** `alive`: whether a signed-in device still exists, so signing it out closes its apps too. */
export function createAppGate(o: { key: Buffer; alive: (deviceId: string) => boolean; days: () => number; now?: () => number }) {
  const now = o.now ?? Date.now;
  const sign = (text: string) => createHmac("sha256", o.key).update(text).digest("base64url");
  const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
  // A ticket works once; kept until it would have expired anyway.
  const used = new Map<string, number>();

  const cookieName = (proto: string) => (proto === "https" ? `__Host-${APP_COOKIE}` : APP_COOKIE);
  const cookieFor = (deviceId: string, host: string) => `${deviceId}.${sign(`cookie|${deviceId}|${host}`)}`;

  function admits(value: string | undefined, host: string): boolean {
    const [deviceId, sig, extra] = (value ?? "").split(".");
    return !!deviceId && !!sig && extra === undefined && same(sig, cookieFor(deviceId, host).slice(deviceId.length + 1)) && o.alive(deviceId);
  }

  /** The device a ticket for this host names, once; null when it is forged, expired, used or for another host. */
  function redeem(ticket: string, host: string): string | null {
    for (const [k, exp] of used) if (exp <= now()) used.delete(k);
    const [deviceId, exp, sig, extra] = ticket.split(".");
    if (!deviceId || !exp || !sig || extra !== undefined || Number(exp) <= now() || used.has(sig)) return null;
    if (!same(sig, sign(`ticket|${deviceId}|${exp}|${host}`)) || !o.alive(deviceId)) return null;
    used.set(sig, Number(exp));
    return deviceId;
  }

  const text = (body: string, status: number, headers: Record<string, string> = {}) => new Response(body, { status, headers: { "content-type": "text/plain; charset=utf-8", ...headers } });

  return {
    /** A ticket for one app name (`host` as its Host header has it), for a signed-in device. */
    ticket(deviceId: string, host: string): string {
      const exp = now() + TICKET_MS;
      return `${deviceId}.${exp}.${sign(`ticket|${deviceId}|${exp}|${host}`)}`;
    },

    /**
     * What a request to an app gets instead of the app, or null to pass it on. `host` is its Host header, `cortex` the origin it signs in at.
     * A page load without the cookie goes to Cortex to sign in; anything else (a fetch, a WebSocket) gets a 401 it can show.
     */
    check(req: Request, app: { host: string; cortex: string; proto: "http" | "https" }): Response | null {
      const host = app.host.toLowerCase();
      const url = new URL(req.url);
      const name = cookieName(app.proto);
      if (url.pathname === ENTER_PATH) {
        const next = url.searchParams.get("next") ?? "/";
        // Only a path on this name: `//other.example` would leave it. Checked first, so a refused link does not use up the ticket.
        const local = next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\");
        const deviceId = local ? redeem(url.searchParams.get("t") ?? "", host) : null;
        if (!deviceId) return text("This link to the app has expired. Open the app again from Cortex.", 403);
        const secure = app.proto === "https" ? "; Secure" : "";
        const cookie = `${name}=${cookieFor(deviceId, host)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.round((o.days() * DAY_MS) / 1000)}${secure}`;
        return new Response(null, { status: 302, headers: { location: next, "set-cookie": cookie, "cache-control": "no-store" } });
      }
      if (admits(parse(req.headers.get("cookie") ?? "", name)[name], host)) return null;
      const page = req.method === "GET" && req.headers.get("upgrade") === null && (req.headers.get("accept") ?? "").includes("text/html");
      if (!page) return text("Sign in to Cortex, then reload this app.", 401);
      const back = `${app.proto}://${app.host}${url.pathname}${url.search}`;
      return new Response(null, { status: 302, headers: { location: `${app.cortex}${APP_SIGN_IN}?to=${encodeURIComponent(back)}`, "cache-control": "no-store" } });
    },
  };
}
