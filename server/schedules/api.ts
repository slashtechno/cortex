import { type Context, Hono } from "hono";
import { z } from "zod";
import { getAccount } from "../accounts/store.ts";
import { type SignedIn, signedIn } from "../auth/guard.ts";
import { body } from "../http.ts";
import { findSession } from "../sessions/store.ts";
import { runSchedule } from "./run.ts";
import * as store from "./store.ts";

const start = z.object({
  box: z.string().min(1, "Choose a box"),
  folder: z.string().startsWith("/", "Choose a folder"),
  account_id: z.string({ error: "Choose a model" }).min(1, "Choose a model"),
  model: z.string().min(1, "Choose a model"),
  agent_mode: z.string().nullish(),
  mode: z.enum(["strict", "auto"]),
});
const when = {
  text: z.string().trim().min(1, "Write what should be done"),
  timing: z.string().trim().min(1, "Choose when"),
  time_zone: z.string().min(1),
};
const input = z.union([
  z.object({ ...when, session_id: z.string(), start: z.null() }),
  z.object({ ...when, session_id: z.null(), start }),
]);

type Request = Context<SignedIn>;
const missing = (c: Request) => c.json({ error: "That schedule no longer exists" }, 404);

/** Says what is wrong when a schedule names something that is not the user's. */
function problemWith(userId: string, { session_id, start }: z.infer<typeof input>) {
  if (session_id && findSession(session_id)?.user_id !== userId) return "That session no longer exists";
  if (start && !getAccount(userId, start.account_id))
    return "That account was removed. Choose another model.";
}

export const schedules = new Hono<SignedIn>()
  .use(signedIn)
  .get("/schedules", (c) => c.json(store.listSchedules(c.var.user.id)))
  .post("/schedules", body(input), (c) => {
    const error = problemWith(c.var.user.id, c.req.valid("json"));
    if (error) return c.json({ error }, 404);
    return c.json({ id: store.saveSchedule(c.var.user.id, c.req.valid("json")).id });
  })
  .put("/schedules/:id", body(input), (c) => {
    const error = problemWith(c.var.user.id, c.req.valid("json"));
    if (error) return c.json({ error }, 404);
    if (!store.getSchedule(c.var.user.id, c.req.param("id"))) return missing(c);
    store.saveSchedule(c.var.user.id, c.req.valid("json"), c.req.param("id"));
    return c.json({});
  })
  .post("/schedules/:id/pause", body(z.object({ paused: z.boolean() })), (c) => {
    const schedule = store.getSchedule(c.var.user.id, c.req.param("id"));
    if (!schedule) return missing(c);
    store.pauseSchedule(schedule, c.req.valid("json").paused);
    return c.json({});
  })
  .post("/schedules/:id/run", async (c) => {
    const schedule = store.getSchedule(c.var.user.id, c.req.param("id"));
    if (!schedule) return missing(c);
    return c.json({ session: await runSchedule(schedule) });
  })
  .delete("/schedules/:id", (c) => {
    const schedule = store.getSchedule(c.var.user.id, c.req.param("id"));
    if (!schedule) return missing(c);
    store.deleteSchedule(schedule);
    return c.json({});
  });
