// A task's live browser view: a WebSocket the panel watches and, with control, drives. The relay itself is in browser/live.ts.
import { Hono } from "hono";
import { upgradeWebSocket } from "hono/bun";
import type { ApiDeps } from "./deps.ts";

export function browserRoutes(o: ApiDeps) {
  const app = new Hono();
  app.get(
    "/tasks/:id/browser",
    (c, next) => (o.store.task(c.req.param("id")) ? next() : c.json({ error: "No such task" }, 404)),
    upgradeWebSocket((c) => {
      const id = c.req.param("id")!;
      // The panel's own id, so a reconnect keeps control; anything else gets a fresh one.
      const panel = c.req.query("viewer");
      const viewerId = panel && /^[\w-]{8,64}$/.test(panel) ? panel : undefined;
      let viewer: ReturnType<ApiDeps["live"]["connect"]> | null = null;
      return {
        onOpen: (_e, ws) => void (viewer = o.live.connect(id, (m) => ws.send(m), viewerId)),
        onMessage: (e) => viewer?.receive(String(e.data)),
        onClose: () => viewer?.close(),
      };
    }),
  );
  return app;
}
