import { zValidator } from "@hono/zod-validator";
import type { ZodType } from "zod";

/** Checks a request's JSON, and answers a mistake in the words the form shows. */
export const body = <Schema extends ZodType>(schema: Schema) =>
  zValidator("json", schema, (result, c) => {
    if (!result.success)
      return c.json({ error: result.error.issues[0]?.message ?? "That is not valid" }, 400);
  });
