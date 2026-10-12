import { Hono } from "hono";
import { ChatError } from "../sessions/service.ts";
import { reclaimSpace, storageSizes } from "../storage/vacuum.ts";
import { errorMessage } from "./validate.ts";

// How much disk the databases use, and a way to give back what deleted chats left behind.
export const storageRoutes = new Hono()
  .get("/storage", (c) => c.json(storageSizes()))
  .post("/storage/reclaim", async (c) => {
    try {
      return c.json(await reclaimSpace());
    } catch (err) {
      if (err instanceof ChatError) return c.json({ error: err.message }, err.status);
      return c.json({ error: errorMessage(err) }, 500);
    }
  });
