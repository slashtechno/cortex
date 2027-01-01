import type { IncomingMessage } from "node:http";
import type { Context } from "hono";
import { getCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import { parse } from "hono/utils/cookie";
import { type User, userForToken } from "./users.ts";

/** With https, a name that only Cortex's own address can set, so no other site on its domain can replace it. */
export const cookieNames = { https: "__Host-cortex", http: "cortex" };
/** What a browser keeps while it is at the login server. */
export const oidcCookieNames = { https: "__Host-cortex-oidc", http: "cortex-oidc" };

const loginIn = (cookies: Record<string, string>) =>
  cookies[cookieNames.https] ?? cookies[cookieNames.http] ?? "";
export const loginOf = (c: Context) => loginIn(getCookie(c));

export type SignedIn = { Variables: { user: User } };

/** Lets a request through only for a signed-in user, who the route then finds as c.var.user. */
export const signedIn = createMiddleware<SignedIn>(async (c, next) => {
  const user = userForToken(loginOf(c), "login");
  // Only this answers 401: the page then shows the sign-in page again. A wrong password is a 403.
  if (!user) return c.json({ error: "Sign in first" }, 401);
  c.set("user", user);
  await next();
});

/** The same for a socket, which has no route: whose page opens it, if they are signed in. */
export function userOfPage({ headers }: IncomingMessage): User | undefined {
  // A page of another site can open one with the user's cookie, so its address must be ours.
  const origin = headers.origin && new URL(headers.origin).host;
  if (origin === headers.host) return userForToken(loginIn(parse(headers.cookie ?? "")), "login");
}

export const adminOnly = createMiddleware<SignedIn>(async (c, next) => {
  if (!c.var.user.admin) return c.json({ error: "Only an admin can do that" }, 403);
  await next();
});

/** Slows down guessing: after five tries for a name without success, each next one waits a minute. */
const tries = new Map<string, { count: number; last: number }>();
const minute = 60 * 1000;

export function tooManyTries(name: string) {
  const before = tries.get(name.toLowerCase());
  return before !== undefined && before.count >= 5 && Date.now() - before.last < minute;
}

/** Counts a try before it is checked, which takes a moment: many at once would all get through otherwise. */
export function countTry(name: string) {
  const key = name.toLowerCase();
  const count = (tries.get(key)?.count ?? 0) + 1;
  tries.delete(key); // so that the oldest stays first
  tries.set(key, { count, last: Date.now() });
  if (tries.size > 10_000) tries.delete(tries.keys().next().value!); // made-up names must not fill the memory
}

export const forgetTries = (name: string) => tries.delete(name.toLowerCase());
