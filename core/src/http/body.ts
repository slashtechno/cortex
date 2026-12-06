// Request bodies checked against a schema; a bad one answers 400 with the first problem.
import type { Context } from "hono";
import type { z } from "zod";

export async function body<T>(c: Context, schema: z.ZodType<T>): Promise<T | Response> {
  const r = schema.safeParse(await c.req.json().catch(() => null));
  return r.success ? r.data : c.json({ error: r.error.issues[0]?.message ?? "Invalid request" }, 400);
}
