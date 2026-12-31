import { Hono } from "hono";
import { z } from "zod";
import { type SignedIn, signedIn } from "../auth/guard.ts";
import { body } from "../http.ts";
import { deleteMemory, listMemories, saveMemory } from "./store.ts";

const input = z.object({
  title: z.string().trim().min(1, "Give it a title").max(120),
  text: z.string().trim().min(1, "Write what to remember"),
  always: z.boolean(),
});

export const memories = new Hono<SignedIn>()
  .use(signedIn)
  .get("/memories", (c) => c.json(listMemories(c.var.user.id)))
  .post("/memories", body(input), (c) => c.json({ id: saveMemory(c.var.user.id, c.req.valid("json")) }))
  .put("/memories/:id", body(input), (c) =>
    c.json({ id: saveMemory(c.var.user.id, c.req.valid("json"), c.req.param("id")) }),
  )
  .delete("/memories/:id", (c) => {
    deleteMemory(c.var.user.id, c.req.param("id"));
    return c.json({});
  });
