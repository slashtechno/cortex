import { Hono } from "hono";
import { reclaimSpace, storageSizes } from "../storage/vacuum.ts";
import { failure } from "./validate.ts";

// How much disk the databases use, and a way to give back what deleted chats left behind.
export const storageRoutes = new Hono()
  .get("/storage", (c) => c.json(storageSizes()))
  .post("/storage/reclaim", async (c) => {
    try {
      return c.json(await reclaimSpace());
    } catch (err) {
      return failure(c, err);
    }
  });
