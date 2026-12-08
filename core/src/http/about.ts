// Settings, General: the version and health.
import { Hono } from "hono";
import type { ApiDeps } from "./deps.ts";

export function aboutRoutes(o: ApiDeps) {
  const app = new Hono();
  app.get("/about", async (c) => c.json(await o.about()));
  return app;
}
