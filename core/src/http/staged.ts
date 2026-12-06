// Staged calls: the list across tasks, and Apply or Discard through the same claim as an approval.
import { Hono } from "hono";
import { z } from "zod";
import type { StagedSummary } from "@cortex/shared";
import type { ApiDeps } from "./deps.ts";
import { body } from "./body.ts";

const Decide = z.object({ decision: z.enum(["apply", "discard"]) });

export function stagedRoutes(o: ApiDeps) {
  const { store, runner } = o;
  const app = new Hono();
  app.get("/staged", (c) =>
    c.json(
      store.stagedActions().map(
        (a): StagedSummary => ({
          actionId: a.id,
          taskId: a.taskId,
          taskTitle: store.task(a.taskId)?.title ?? "",
          tool: a.tool,
          args: a.args,
          reason: a.reason,
          createdAt: a.createdAt,
          expiresAt: a.expiresAt,
        }),
      ),
    ),
  );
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
