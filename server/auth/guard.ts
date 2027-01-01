import type { IncomingMessage } from "node:http";
import { getCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import { parse } from "hono/utils/cookie";
import { type User, userForToken } from "./users.ts";

export const cookieName = "cortex";

export type SignedIn = { Variables: { user: User } };

/** Lets a request through only for a signed-in user, who the route then finds as c.var.user. */
export const signedIn = createMiddleware<SignedIn>(async (c, next) => {
  const user = userForToken(getCookie(c, cookieName) ?? "", "login");
  // Only this answers 401: the page then shows the sign-in page again. A wrong password is a 403.
  if (!user) return c.json({ error: "Sign in first" }, 401);
  c.set("user", user);
  await next();
});

/** The same for a socket, which has no route: whose page opens it, if they are signed in. */
export function userOfPage({ headers }: IncomingMessage): User | undefined {
  // A page of another site can open one with the user's cookie, so its address must be ours.
  const origin = headers.origin && new URL(headers.origin).host;
  if (origin === headers.host) return userForToken(parse(headers.cookie ?? "")[cookieName] ?? "", "login");
}

export const adminOnly = createMiddleware<SignedIn>(async (c, next) => {
  if (!c.var.user.admin) return c.json({ error: "Only an admin can do that" }, 403);
  await next();
});

/** Slows down guessing: after five wrong tries for a name, each next one waits a minute. */
const failures = new Map<string, { count: number; last: number }>();
const minute = 60 * 1000;

export function tooManyTries(name: string) {
  const failed = failures.get(name.toLowerCase());
  return failed !== undefined && failed.count >= 5 && Date.now() - failed.last < minute;
}

export function countTry(name: string, worked: boolean) {
  const key = name.toLowerCase();
  if (worked) failures.delete(key);
  else failures.set(key, { count: (failures.get(key)?.count ?? 0) + 1, last: Date.now() });
  if (failures.size > 10_000) failures.clear(); // made-up names must not fill the memory
}
