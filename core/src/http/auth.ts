// Sign in, sign out, and the session check every other route sits behind.
import { LINK_PATH } from "@cortex/shared";
import { Hono, type Context, type MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { rmSync } from "node:fs";
import { isIP } from "node:net";
import { z } from "zod";
import type { AuthState, PasskeyChallenge, PasskeySummary, TotpSetup } from "@cortex/shared";
import { createRateLimit, createSessions, deviceName, setPassword, verifyPassword, type PasskeySite } from "../auth/index.ts";
import type { ApiDeps } from "./deps.ts";
import { clientIp, proxyUser, requestProto } from "./peer.ts";
import { APP_SIGN_IN, ENTER_PATH } from "../apps/gate.ts";
import { addressOf } from "./apps.ts";

/** The session cookie over plain HTTP; over HTTPS the `__Host-` name, which no other host (an app's) can set or shadow. Core strips both from requests to the box (http/front.ts). */
export const SESSION_COOKIE = "cortex_session";
export const SECURE_SESSION_COOKIE = `__Host-${SESSION_COOKIE}`;
/** Reachable without a session. */
export const PUBLIC_ROUTES = new Set([
  "/api/health",
  "/api/health/live",
  "/api/health/ready",
  "/api/auth",
  "/api/auth/login",
  "/api/auth/logout",
  "/api/auth/passkey/options",
  "/api/auth/passkey/login",
  APP_SIGN_IN,
  // Checks a one-time code or a key of its own.
  LINK_PATH,
]);

const Login = z.object({ password: z.string().min(1).max(1000), code: z.string().max(40).optional() });
const Change = z.object({ current: z.string().max(1000), password: z.string().min(1, "Enter a new password.").max(1000) });
const Password = z.object({ password: z.string().max(1000) });
const Code = z.object({ code: z.string().min(1, "Enter the code.").max(40) });
const Checked = z.object({ password: z.string().max(1000), code: z.string().max(40).optional() });
const Ceremony = z.object({ id: z.string().max(100), response: z.record(z.string(), z.unknown()) });
const Name = z.object({ name: z.string().trim().min(1, "Enter a name.").max(100) });

type Failure = { error: string; field?: string };

export function authRoutes(o: ApiDeps) {
  const sessions = createSessions(o.store);
  const { settings } = o;
  const limit = createRateLimit();
  const days = () => settings.get().sessionDays;
  // The cookie name for each request, set by requireSession from the protocol the browser used.
  const secureRequests = new WeakSet<Request>();
  const cookieName = (c: Context) => (secureRequests.has(c.req.raw) ? SECURE_SESSION_COOKIE : SESSION_COOKIE);
  const token = (c: Context) => getCookie(c, cookieName(c));

  /** The signed-in device of a request that passed the session check. */
  const device = (c: Context) => sessions.verify(token(c), days());

  /** A new device session after a sign-in. */
  const openSession = (c: Context, how: "own" | "proxy") => {
    const { token } = sessions.create(c.req.header("user-agent") ?? "", days());
    // The generated password has done its job once someone signs in with it; a proxy sign-in leaves it to print.
    if (how === "own" && o.passwordFile) rmSync(o.passwordFile, { force: true });
    const secure = secureRequests.has(c.req.raw);
    setCookie(c, cookieName(c), token, { httpOnly: true, sameSite: "Lax", path: "/", secure, maxAge: days() * 86_400 });
    return sessions.verify(token, days())!.id;
  };
  const startSession = (c: Context) => (openSession(c, "own"), c.body(null, 204));

  /** Whether the sign-in proxy names Cortex's owner; false from any other peer, or without CORTEX_PROXY_USER. */
  const proxyOwner = (c: Context) => !!o.proxyUser && proxyUser(c) === o.proxyUser;
  /** The sign-in proxy names someone else: a session opened in this browser belongs to another person. */
  const proxyStranger = (c: Context) => !!o.proxyUser && proxyUser(c) !== null && proxyUser(c) !== o.proxyUser;

  const requireSession: MiddlewareHandler = async (c, next) => {
    if (requestProto(c, o.sites) === "https") secureRequests.add(c.req.raw);
    if (PUBLIC_ROUTES.has(c.req.path)) return next();
    if (proxyStranger(c)) return c.json({ error: "Signed in at the proxy as someone else. Sign out there, then open Cortex again." }, 401);
    if (device(c)) return next();
    return c.json({ error: "Sign in to continue." }, 401);
  };

  /** The address this browser uses, as a WebAuthn site; null for an IP address, which browsers refuse as an RP ID. */
  const siteOf = async (c: Context): Promise<PasskeySite | null> => {
    const a = await addressOf(c, o);
    return a && !isIP(a.host) ? { rpId: a.host, origin: new URL(a.url).origin } : null;
  };
  const noSite = (c: Context) => c.json({ error: "Passkeys need a name such as localhost, not an IP address." }, 400);

  const app = new Hono();
  // A browser the sign-in proxy signed in as the owner gets a device session here, so push, the device list and sign-out work as for any other.
  app.get("/auth", (c) => {
    const firstLogin = !o.store.home().firstLoginAt;
    if (proxyStranger(c)) return c.json({ signedIn: false, firstLogin } satisfies AuthState);
    if (!device(c) && proxyOwner(c)) {
      openSession(c, "proxy");
      return c.json({ signedIn: true, firstLogin } satisfies AuthState);
    }
    return c.json({ signedIn: !!device(c), firstLogin } satisfies AuthState);
  });

  // An app's name sends a browser here without its cookie; a signed-in one goes back with a ticket for that name, any other to the sign-in first.
  app.get("/auth/app", async (c) => {
    const to = c.req.query("to") ?? "";
    const here = await addressOf(c, o);
    const target = URL.canParse(to) ? new URL(to) : null;
    const app = target && o.apps.at(target.host, target.protocol === "https:" ? "https" : "http");
    if (!here || !target || !app || app.cortex !== new URL(here.url).origin) return c.text("That is not an app of this Cortex.", 400);
    if (proxyStranger(c)) return c.text("Signed in at the proxy as someone else. Sign out there, then open the app again.", 401);
    const id = device(c)?.id ?? (proxyOwner(c) ? openSession(c, "proxy") : null);
    if (!id) return c.redirect(`/login?next=${encodeURIComponent(`${APP_SIGN_IN}?to=${encodeURIComponent(to)}`)}`, 302);
    const ticket = o.gate.ticket(id, target.host.toLowerCase());
    return c.redirect(`${target.origin}${ENTER_PATH}?t=${encodeURIComponent(ticket)}&next=${encodeURIComponent(`${target.pathname}${target.search}`)}`, 302);
  });

  const verify = (p: string) => (o.verifyPassword ?? ((x: string) => verifyPassword(o.store, x)))(p);

  /** Runs a password or code check through the login's limits: per-address backoff and one verification at a time. */
  async function limited(c: Context, check: () => Promise<Failure | null>): Promise<Response | { succeeded: () => void }> {
    const ip = clientIp(c);
    const wait = limit.retryAfter(ip);
    if (wait) return c.json({ error: `Too many attempts. Try again in ${Math.ceil(wait / 60)} min.` }, 429, { "retry-after": String(wait) });
    const busy = limit.queueFull();
    if (busy) return c.json({ error: `Too many sign-in attempts at once. Try again in ${busy} s.` }, 429, { "retry-after": String(busy) });
    const attempt = limit.attempt(ip);
    const failed = await limit.serial(o.sleep ?? Bun.sleep, check);
    return failed ? c.json(failed, 401) : attempt;
  }

  const passwordCheck =
    (password: string | null, error = "That password is not right.", field?: string) =>
    async (): Promise<Failure | null> =>
      password !== null && password !== "" && (await verify(password)) ? null : { error, ...(field ? { field } : {}) };

  /** The second step when two-factor is on: a current code or an unused recovery code. */
  const codeCheck = async (code: string | undefined): Promise<Failure | null> => {
    if (!o.totp.enabled()) return null;
    if (!code?.trim()) return { error: "Enter the 6-digit code from the authenticator app, or a recovery code.", field: "code" };
    return (await o.totp.verify(code)) ? null : { error: "That code is not right. Codes change every 30 seconds.", field: "code" };
  };

  app.post("/auth/login", async (c) => {
    const body = Login.safeParse(await c.req.json().catch(() => null));
    const r = await limited(c, async () => (await passwordCheck(body.success ? body.data.password : null)()) ?? (await codeCheck(body.success ? body.data.code : undefined)));
    if (r instanceof Response) return r;
    r.succeeded();
    return startSession(c);
  });

  app.post("/auth/passkey/options", async (c) => {
    const site = await siteOf(c);
    return site ? c.json((await o.passkeys.loginOptions(site)) satisfies PasskeyChallenge) : noSite(c);
  });

  // A passkey replaces the password and the code; failures count toward the same lockout.
  app.post("/auth/passkey/login", async (c) => {
    const site = await siteOf(c);
    if (!site) return noSite(c);
    const b = Ceremony.safeParse(await c.req.json().catch(() => null));
    const r = await limited(c, async () =>
      b.success && (await o.passkeys.login(b.data.id, b.data.response, site)) ? null : { error: "That passkey did not work here. Try again, or use the password." },
    );
    if (r instanceof Response) return r;
    r.succeeded();
    return startSession(c);
  });

  // Any length is accepted; every other device is signed out and this one stays.
  app.post("/auth/password", async (c) => {
    const body = Change.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: body.error.issues[0]?.message ?? "Invalid request." }, 400);
    const r = await limited(c, passwordCheck(body.data.current, "The current password is not right.", "current"));
    if (r instanceof Response) return r.status === 401 ? c.json(await r.json(), 400) : r;
    r.succeeded();
    const device = sessions.verify(token(c), days());
    await setPassword(o.store, body.data.password, { ...(device ? { keep: device.id } : {}), ...(o.passwordFile ? { file: o.passwordFile } : {}) });
    return c.body(null, 204);
  });

  app.get("/auth/totp", (c) => c.json(o.totp.state()));

  // A new pending secret needs the password, so a borrowed signed-in browser cannot take over two-factor.
  app.post("/auth/totp/setup", async (c) => {
    const b = Password.safeParse(await c.req.json().catch(() => null));
    if (o.totp.enabled()) return c.json({ error: "Two-factor is already on. Turn it off first to set up another app." }, 409);
    const r = await limited(c, passwordCheck(b.success ? b.data.password : null, "The password is not right.", "password"));
    if (r instanceof Response) return r.status === 401 ? c.json(await r.json(), 400) : r;
    r.succeeded();
    return c.json(o.totp.begin() satisfies TotpSetup);
  });

  app.post("/auth/totp/enable", async (c) => {
    const b = Code.safeParse(await c.req.json().catch(() => null));
    if (!b.success) return c.json({ error: b.error.issues[0]?.message ?? "Invalid request.", field: "code" }, 400);
    const codes = await o.totp.confirm(b.data.code);
    if (!codes) return c.json({ error: "That code is not right. Check the device's clock and enter the current code.", field: "code" }, 400);
    return c.json({ codes });
  });

  /** The password and, when two-factor is on, a current or recovery code. */
  const bothChecked = async (c: Context) => {
    const b = Checked.safeParse(await c.req.json().catch(() => null));
    const r = await limited(
      c,
      async () => (await passwordCheck(b.success ? b.data.password : null, "The password is not right.", "password")()) ?? (await codeCheck(b.success ? b.data.code : undefined)),
    );
    if (r instanceof Response) return r.status === 401 ? c.json(await r.json(), 400) : r;
    r.succeeded();
    return null;
  };

  app.post("/auth/totp/disable", async (c) => {
    if (!o.totp.enabled()) return c.json({ error: "Two-factor is off." }, 409);
    if (o.store.home().tailscaleMode === "funnel") return c.json({ error: "Turn off Tailscale Funnel in Settings, Access first: it needs two-factor." }, 409);
    const refused = await bothChecked(c);
    if (refused) return refused;
    o.totp.disable();
    return c.body(null, 204);
  });

  app.post("/auth/totp/codes", async (c) => {
    if (!o.totp.enabled()) return c.json({ error: "Two-factor is off." }, 409);
    const refused = await bothChecked(c);
    if (refused) return refused;
    return c.json({ codes: await o.totp.renewCodes() });
  });

  app.get("/auth/passkeys", (c) => c.json(o.passkeys.list() satisfies PasskeySummary[]));

  // Adding one needs the password and a code, so a borrowed signed-in browser cannot.
  app.post("/auth/passkeys/options", async (c) => {
    const site = await siteOf(c);
    if (!site) return noSite(c);
    const refused = await bothChecked(c);
    if (refused) return refused;
    return c.json((await o.passkeys.registrationOptions(site, device(c)!.id)) satisfies PasskeyChallenge);
  });

  app.post("/auth/passkeys", async (c) => {
    const site = await siteOf(c);
    if (!site) return noSite(c);
    const b = Ceremony.safeParse(await c.req.json().catch(() => null));
    const saved = b.success && (await o.passkeys.register(b.data.id, b.data.response, site, device(c)!.id, deviceName(c.req.header("user-agent") ?? "")));
    return saved ? c.json(saved satisfies PasskeySummary) : c.json({ error: "The passkey was not saved. Try again." }, 400);
  });

  app.patch("/auth/passkeys/:id", async (c) => {
    const b = Name.safeParse(await c.req.json().catch(() => null));
    if (!b.success) return c.json({ error: b.error.issues[0]?.message ?? "Invalid request.", field: "name" }, 400);
    return o.store.renamePasskey(c.req.param("id"), b.data.name) ? c.body(null, 204) : c.json({ error: "No such passkey." }, 404);
  });

  app.delete("/auth/passkeys/:id", async (c) => {
    const b = Password.safeParse(await c.req.json().catch(() => null));
    const r = await limited(c, passwordCheck(b.success ? b.data.password : null, "The password is not right.", "password"));
    if (r instanceof Response) return r.status === 401 ? c.json(await r.json(), 400) : r;
    r.succeeded();
    return o.store.deletePasskey(c.req.param("id")) ? c.body(null, 204) : c.json({ error: "No such passkey." }, 404);
  });

  app.post("/auth/logout", (c) => {
    sessions.revoke(token(c));
    deleteCookie(c, cookieName(c), { path: "/", secure: secureRequests.has(c.req.raw) });
    return c.body(null, 204);
  });

  return { app, requireSession, device };
}
