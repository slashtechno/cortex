import { Hono } from "hono";
import { z } from "zod";
import { loginOf, type SignedIn, signedIn } from "../auth/guard.ts";
import { body } from "../http.ts";
import { hasPush, pushKeys, setPush } from "./send.ts";

const subscription = z.object({
  endpoint: z.url({ protocol: /^https$/ }),
  keys: z.object({ p256dh: z.string(), auth: z.string() }),
});

/** Notifications of the browser that asks. */
export const push = new Hono<SignedIn>()
  .use(signedIn)
  .get("/push", (c) => c.json({ on: hasPush(loginOf(c)), key: pushKeys(c.var.user.id).publicKey }))
  .put("/push", body(subscription), (c) => {
    setPush(loginOf(c), c.req.valid("json"));
    return c.json({});
  })
  .delete("/push", (c) => {
    setPush(loginOf(c), null);
    return c.json({});
  });
