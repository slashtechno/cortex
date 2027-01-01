// The whole web API. The web app takes its types from here.
import { Hono } from "hono";
import { csrf } from "hono/csrf";
import { HTTPException } from "hono/http-exception";
import { streamSSE } from "hono/streaming";
import { accounts } from "./accounts/api.ts";
import { account, ways } from "./auth/api.ts";
import { loginOf, type SignedIn, signedIn } from "./auth/guard.ts";
import { userForToken } from "./auth/users.ts";
import { boxes } from "./boxes/api.ts";
import { type Change, changes } from "./changes.ts";
import { connections } from "./connections/api.ts";
import { extension } from "./connections/browser.ts";
import { getSetting } from "./db.ts";
import { memories } from "./memories/api.ts";
import { push } from "./push/api.ts";
import { schedules } from "./schedules/api.ts";
import { setZone } from "./schedules/store.ts";
import { sessions } from "./sessions/api.ts";
import { skills } from "./skills/skills.ts";
import { zoneNamed } from "./zones.ts";

/** Sends an open page everything of its user's that changes. After a break the page loads its lists again. */
const events = new Hono<SignedIn>().use(signedIn).get("/events", (c) =>
  streamSSE(c, async (stream) => {
    // The first browser says where the user is. After that, only the user changes it, in their profile.
    const zone = c.req.query("zone");
    if (zone && zoneNamed(zone) && !getSetting(c.var.user.id, "timeZone")) setZone(c.var.user.id, zone);
    const send = (userId: string, change: Change) => {
      if (userId === c.var.user.id) stream.writeSSE({ data: JSON.stringify(change) });
    };
    changes.on("change", send);
    stream.onAbort(() => {
      changes.off("change", send);
    });
    // Says hello now and then, so that both sides notice a connection that died silently. Ends once signed out.
    while (!stream.aborted && userForToken(loginOf(c), "login")) {
      await stream.writeSSE({ event: "alive", data: "" });
      await stream.sleep(15_000);
    }
  }),
);

export const api = new Hono()
  .use(csrf())
  .route("/", ways)
  .route("/", extension) // before those below, which are only for who is signed in
  .route("/", account)
  .route("/", boxes)
  .route("/", accounts)
  .route("/", connections)
  .route("/", memories)
  .route("/", skills)
  .route("/", sessions)
  .route("/", schedules)
  .route("/", push)
  .route("/", events);

api.onError((error, c) => {
  if (error instanceof HTTPException) return error.getResponse();
  // Most are written for the user, whose page shows them. The rest are bugs, which are found by this.
  console.error(`${c.req.method} ${c.req.path}:`, error);
  return c.json({ error: error.message }, 500);
});

export type Api = typeof api;
