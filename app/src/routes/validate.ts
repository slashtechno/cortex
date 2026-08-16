import { validator } from "hono/validator";
import type { z } from "zod";

// Wraps a zod schema as Hono's "json" validator — c.req.valid("json") then carries a real
// type Hono's RPC client (web/app/lib/api.ts's hc<AppType>()) can actually see, instead of
// the untyped c.req.json<T>() every route used before (a type argument with no runtime
// schema behind it, invisible to Hono's client type inference). Schemas below mirror each
// route's old inline type as closely as possible — this only fixes the client's types, route
// handlers still do their own field-level checks and error messages, unchanged.
export function jsonBody<T extends z.ZodTypeAny>(schema: T) {
  return validator("json", (value, c) => {
    const parsed = schema.safeParse(value);
    return parsed.success ? parsed.data : c.json({ error: "invalid body" }, 400);
  });
}
