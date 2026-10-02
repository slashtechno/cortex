import type { Context } from "hono";
import { validator } from "hono/validator";
import type { z } from "zod";

// Typed zod validator for Hono's "json" target, so the RPC client (web/app/lib/api.ts) can see
// the body type. Handlers still do their own field-level checks.
export function jsonBody<T extends z.ZodTypeAny>(schema: T) {
  return validator("json", (value, c) => {
    const parsed = schema.safeParse(value);
    return parsed.success ? parsed.data : c.json({ error: "invalid body" }, 400);
  });
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function badRequest(c: Context, err: unknown) {
  return c.json({ error: errorMessage(err) }, 400);
}
