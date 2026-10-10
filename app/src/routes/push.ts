import { Hono } from "hono";
import { z } from "zod";
import { listSubscriptions, removeSubscription, saveSubscription } from "../push/store.ts";
import { getVapid } from "../push/vapid.ts";
import { jsonBody } from "./validate.ts";

const subscriptionSchema = z.object({ endpoint: z.url(), keys: z.object({ p256dh: z.string().min(1), auth: z.string().min(1) }) });
const endpointSchema = z.object({ endpoint: z.string().min(1) });

export const pushRoutes = new Hono()
  .get("/push", async (c) => c.json({ publicKey: (await getVapid()).publicKey, subscriptions: listSubscriptions().length }))
  .post("/push/subscribe", jsonBody(subscriptionSchema), (c) => (saveSubscription(c.req.valid("json")), c.json({ ok: true })))
  .post("/push/unsubscribe", jsonBody(endpointSchema), (c) => (removeSubscription(c.req.valid("json").endpoint), c.json({ ok: true })));
