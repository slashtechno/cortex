// Request bodies checked against a schema; a bad one answers 400 with the first problem and the field it is in.
import type { Context } from "hono";
import { z } from "zod";

/** The ids a bulk action names. */
export const Ids = z.array(z.string().min(1).max(64)).min(1).max(1000);

/** Tasks or apps to move, and the project they go to. */
export const Move = z.object({ ids: Ids, projectId: z.string().min(1) });

/** The projects something is available in. */
export const ProjectIds = z.object({ projectIds: z.array(z.string()).max(1000) });

export async function body<T>(c: Context, schema: z.ZodType<T>): Promise<T | Response> {
  const r = schema.safeParse(await c.req.json().catch(() => null));
  if (r.success) return r.data;
  const [issue] = r.error.issues;
  return c.json({ error: issue?.message ?? "Invalid request", field: issue?.path.findLast((p) => typeof p === "string") }, 400);
}
