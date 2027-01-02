import { zValidator } from "@hono/zod-validator";
import type { Context } from "hono";
import type { ZodType } from "zod";

/** Checks a request's JSON, and answers a mistake in the words the form shows. */
export const body = <Schema extends ZodType>(schema: Schema) =>
  zValidator("json", schema, (result, c) => {
    if (result.success) return;
    const [issue] = result.error.issues;
    const tooLong = issue?.code === "too_big" && issue.origin === "string";
    return c.json(
      {
        error: tooLong ? `Use at most ${issue.maximum} characters` : (issue?.message ?? "That is not valid"),
      },
      400,
    );
  });

/** The token a program sends with a request. */
export const tokenIn = (c: Context) => (c.req.header("authorization") ?? "").replace(/^Bearer /, "");
