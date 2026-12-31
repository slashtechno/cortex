// The whole web API. The web app takes its types from here.
import { Hono } from "hono";
import { csrf } from "hono/csrf";
import { HTTPException } from "hono/http-exception";
import { streamSSE } from "hono/streaming";
import { accounts } from "./accounts/api.ts";
import { account, ways } from "./auth/api.ts";
import { type SignedIn, signedIn } from "./auth/guard.ts";
import { boxes } from "./boxes/api.ts";
import { type Change, changes } from "./changes.ts";
import { sessions } from "./sessions/api.ts";

/** Sends an open page everything of its user's that changes. After a break the page loads its lists again. */
const events = new Hono<SignedIn>().use(signedIn).get("/events", (c) =>
  streamSSE(c, async (stream) => {
    const send = (userId: string, change: Change) => {
      if (userId === c.var.user.id) stream.writeSSE({ data: JSON.stringify(change) });
    };
    changes.on("change", send);
    stream.onAbort(() => {
      changes.off("change", send);
    });
    // Says hello now and then, so that both sides notice a connection that died silently.
    while (!stream.aborted) {
      await stream.writeSSE({ event: "alive", data: "" });
      await stream.sleep(15_000);
    }
  }),
);

export const api = new Hono()
  .use(csrf())
  .route("/", ways)
  .route("/", account)
  .route("/", boxes)
  .route("/", accounts)
  .route("/", sessions)
  .route("/", events);

api.onError((error, c) => {
  if (error instanceof HTTPException) return error.getResponse();
  // Every error here is written for the user, whose page shows it.
  return c.json({ error: error.message }, 500);
});

export type Api = typeof api;
