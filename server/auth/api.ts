import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import { Secret, TOTP } from "otpauth";
import QRCode from "qrcode";
import { z } from "zod";
import { leavePouch } from "../boxes/live.ts";
import { disconnect } from "../connections/browser.ts";
import { listConnections } from "../connections/store.ts";
import { setSetting } from "../db.ts";
import { body } from "../http.ts";
import { stopSessionsOf } from "../sessions/runs.ts";
import { zoneOf } from "../time.ts";
import { zoneNamed } from "../zones.ts";
import {
  adminOnly,
  cookieNames,
  countTry,
  forgetTries,
  loginOf,
  oidcCookieNames,
  type SignedIn,
  signedIn,
  tooManyTries,
} from "./guard.ts";
import { finishOidc, loginServer, onlyOidc, startOidc, usesOidc } from "./oidc.ts";
import * as passkeys from "./passkeys.ts";
import * as users from "./users.ts";

const password = z.string().min(10, "Use at least 10 characters");
const name = z.string().trim().min(1, "Enter a name").max(60);

/** The address the user has open, which passkeys belong to. A browser does not let a page change this header. */
const originOf = (c: Context) => c.req.header("origin") ?? "";

const secureOf = (c: Context) => originOf(c).startsWith("https:");

/** A cookie that no page can read. */
function keep(c: Context, names: typeof cookieNames, value: string, maxAge: number) {
  const secure = secureOf(c);
  setCookie(c, secure ? names.https : names.http, value, {
    httpOnly: true,
    sameSite: "Lax",
    secure,
    path: "/",
    maxAge,
  });
}

function signIn(c: Context, user: users.User) {
  const browser = c.req.header("user-agent") ?? "";
  keep(c, cookieNames, users.issueToken(user.id, "login", browser), 90 * 24 * 60 * 60);
}

const totpFor = (user: users.User, secret: string) =>
  new TOTP({ issuer: "Cortex", label: user.name, secret: Secret.fromBase32(secret) });

const codeIsRight = (user: users.User, secret: string, code: string) =>
  totpFor(user, secret).validate({ token: code.replaceAll(" ", ""), window: 1 }) !== null;

/** For the ways in that Cortex has itself. They would be a way around the login server when that is to be the only one. */
const own = createMiddleware(async (c, next) => {
  if (onlyOidc) return c.json({ error: `Sign in through ${loginServer}` }, 403);
  await next();
});

/** What anybody can reach: the ways in. */
const small = bodyLimit({ maxSize: 100_000 });
export const ways = new Hono()
  .use("/login", small, own)
  .use("/passkey/*", small, own)
  .use("/invite/*", small, own)
  .use("/oidc/*", small)
  .get("/login-server", (c) => c.json({ loginServer, only: onlyOidc }))
  .post("/oidc/start", async (c) => {
    if (!usesOidc) return c.json({ error: "No login server is set up" }, 404);
    const { url, kept } = await startOidc(originOf(c));
    keep(c, oidcCookieNames, kept, 10 * 60);
    return c.json({ url });
  })
  .post("/oidc/finish", body(z.object({ search: z.string() })), async (c) => {
    if (!usesOidc) return c.json({ error: "No login server is set up" }, 404);
    const kept = getCookie(c, secureOf(c) ? oidcCookieNames.https : oidcCookieNames.http) ?? "";
    keep(c, oidcCookieNames, "", 0);
    const name = await finishOidc(originOf(c), c.req.valid("json").search, kept);
    const user = users.userByName(name);
    // Exactly: "Alice" and "alice" can be two people there.
    if (user?.name !== name)
      return c.json(
        { error: `Nobody here is called ${name}. An admin can add you, or rename you, in Settings, People.` },
        403,
      );
    signIn(c, user);
    return c.json({});
  })
  .post("/login", body(z.object({ name, password: z.string(), code: z.string().default("") })), async (c) => {
    const input = c.req.valid("json");
    if (tooManyTries(input.name)) return c.json({ error: "Too many tries. Wait a minute." }, 429);
    countTry(input.name);
    const user = users.userByName(input.name);
    const right = await users.checkPassword(user, input.password);
    if (!right || !user) return c.json({ error: "That name and password do not match" }, 403);
    if (user.totp && !input.code) return c.json({ needsCode: true });
    if (user.totp && !codeIsRight(user, user.totp, input.code))
      return c.json({ error: "That code is not right" }, 403);
    forgetTries(input.name);
    signIn(c, user);
    return c.json({ needsCode: false });
  })
  .post("/passkey/start", async (c) => c.json(await passkeys.startSignIn(originOf(c))))
  .post("/passkey/finish", async (c) => {
    const user = await passkeys.finishSignIn(originOf(c), await c.req.json());
    if (!user) return c.json({ error: "That passkey is not known here" }, 403);
    signIn(c, user);
    return c.json({});
  })
  .get("/invite/:token", (c) => {
    const user = users.userForToken(c.req.param("token"), "invite");
    if (!user) return c.json({ error: "This link was used or is too old. Ask for a new one." }, 404);
    return c.json({ name: user.name });
  })
  .post("/invite/:token", body(z.object({ name, password })), async (c) => {
    const user = users.userForToken(c.req.param("token"), "invite");
    if (!user) return c.json({ error: "This link was used or is too old. Ask for a new one." }, 404);
    const { name, password } = c.req.valid("json");
    // The login server's username decides who somebody is here, so nobody picks their own.
    if (usesOidc && name !== user.name) return c.json({ error: "Only an admin can change your name" }, 403);
    const other = users.userByName(name);
    if (other && other.id !== user.id) return c.json({ error: "Somebody already has that name" }, 409);
    users.setName(user.id, name);
    await users.setPassword(user.id, password);
    // A reset is also for a lost phone, or for somebody who got in.
    users.setTotp(user.id, "");
    passkeys.deletePasskeys(user.id);
    users.revokeTokens(user.id);
    signIn(c, user);
    return c.json({});
  });

/** The signed-in user's own sign-in, and other people for an admin. */
export const account = new Hono<SignedIn>()
  .use(signedIn)
  .get("/me", (c) => {
    const { id, name, admin, totp } = c.var.user;
    return c.json({ id, name, admin: Boolean(admin), hasTotp: Boolean(totp), timeZone: zoneOf(id) });
  })
  .put(
    "/time-zone",
    body(z.object({ timeZone: z.string().refine(zoneNamed, "Choose a time zone") })),
    (c) => {
      setSetting(c.var.user.id, "timeZone", c.req.valid("json").timeZone);
      return c.json({});
    },
  )
  .post("/logout", (c) => {
    users.revokeToken(loginOf(c));
    deleteCookie(c, cookieNames.https, { path: "/", secure: true });
    deleteCookie(c, cookieNames.http, { path: "/" });
    return c.json({});
  })
  .post("/password", body(z.object({ current: z.string(), password })), async (c) => {
    const input = c.req.valid("json");
    if (!(await users.checkPassword(c.var.user, input.current)))
      return c.json({ error: "The current password is not right" }, 403);
    await users.setPassword(c.var.user.id, input.password);
    users.revokeTokens(c.var.user.id);
    signIn(c, c.var.user);
    return c.json({});
  })
  .get("/devices", (c) => c.json(users.listDevices(c.var.user.id, loginOf(c))))
  .delete("/devices/:id", (c) => {
    users.signOutDevice(c.var.user.id, c.req.param("id"));
    return c.json({});
  })
  .get("/passkeys", (c) => c.json(passkeys.listPasskeys(c.var.user.id)))
  .post("/passkeys/start", own, async (c) => c.json(await passkeys.startRegistering(c.var.user, originOf(c))))
  .post("/passkeys/finish", own, async (c) => {
    const { name, response } = await c.req.json<{ name: string; response: passkeys.RegistrationReply }>();
    await passkeys.finishRegistering(
      c.var.user,
      originOf(c),
      String(name || "Passkey").slice(0, 60),
      response,
    );
    return c.json({});
  })
  .delete("/passkeys/:id", (c) => {
    passkeys.deletePasskey(c.var.user.id, c.req.param("id"));
    return c.json({});
  })
  .post("/totp/start", async (c) => {
    const secret = new Secret().base32;
    return c.json({ secret, picture: await QRCode.toDataURL(totpFor(c.var.user, secret).toString()) });
  })
  .post("/totp/finish", body(z.object({ secret: z.string(), code: z.string() })), (c) => {
    const { secret, code } = c.req.valid("json");
    if (!codeIsRight(c.var.user, secret, code)) return c.json({ error: "That code is not right" }, 400);
    users.setTotp(c.var.user.id, secret);
    return c.json({});
  })
  .post("/totp/remove", body(z.object({ password: z.string() })), async (c) => {
    if (!(await users.checkPassword(c.var.user, c.req.valid("json").password)))
      return c.json({ error: "The password is not right" }, 403);
    users.setTotp(c.var.user.id, "");
    return c.json({});
  })
  .get("/users", adminOnly, (c) =>
    c.json(
      users.listUsers().map(({ id, name, admin, password }) => ({
        id,
        name,
        admin: Boolean(admin),
        joined: Boolean(password),
      })),
    ),
  )
  .post("/users", adminOnly, body(z.object({ name })), (c) => {
    const input = c.req.valid("json");
    if (users.userByName(input.name)) return c.json({ error: "Somebody already has that name" }, 409);
    const { id } = users.addUser(input.name);
    return c.json({ invite: onlyOidc ? null : users.issueToken(id, "invite") });
  })
  .patch("/users/:id", adminOnly, body(z.object({ name })), (c) => {
    const { name } = c.req.valid("json");
    const other = users.userByName(name);
    if (other && other.id !== c.req.param("id"))
      return c.json({ error: "Somebody already has that name" }, 409);
    users.setName(c.req.param("id"), name);
    return c.json({});
  })
  .post("/users/:id/sign-out", adminOnly, (c) => {
    users.revokeTokens(c.req.param("id"));
    return c.json({});
  })
  .post("/users/:id/invite", adminOnly, own, (c) =>
    c.json({ invite: users.issueToken(c.req.param("id"), "invite") }),
  )
  .delete("/users/:id", adminOnly, async (c) => {
    const id = c.req.param("id");
    if (id === c.var.user.id) return c.json({ error: "You cannot remove yourself" }, 400);
    await stopSessionsOf(id);
    leavePouch(id);
    for (const connection of listConnections(id)) disconnect(connection.id);
    users.deleteUser(id);
    return c.json({});
  });
