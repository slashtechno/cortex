// Staged calls: Apply or Discard, one or all, through the same claim as an approval.
import { Hono } from "hono";
import { z } from "zod";
import type { ApiDeps } from "./deps.ts";
import { body, Ids } from "./body.ts";

const Decide = z.object({ decision: z.enum(["apply", "discard"]) });
const Bulk = Decide.extend({ ids: Ids });

export function stagedRoutes(o: ApiDeps) {
  const { runner } = o;
  const app = new Hono();
  // Apply all or Discard all: only the ids the user confirmed, so a call staged meanwhile is left for its own decision.
  app.post("/staged", async (c) => {
    const b = await body(c, Bulk);
    if (b instanceof Response) return b;
    const r = runner.stagedAll(b.ids, b.decision);
    if (b.decision === "discard") await r.done;
    else r.done.catch((e) => console.error(`core: Apply all stopped: ${e instanceof Error ? e.message : e}`));
    return c.json({ count: r.count }, 202);
  });
  // A second tap, from this device or another, finds it already settled.
  app.post("/staged/:id", async (c) => {
    const b = await body(c, Decide);
    if (b instanceof Response) return b;
    const r = runner.staged(c.req.param("id"), b.decision);
    if (r.ok) return c.json({ state: r.action.state }, 202);
    if (!r.action) return c.json({ error: "No such staged action" }, 404);
    return c.json({ error: `Already ${r.action.state === "approved" ? "applied" : r.action.state === "denied" ? "discarded" : r.action.state}.`, state: r.action.state }, 409);
  });
  return app;
}
