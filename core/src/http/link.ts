// Where the user's paired programs connect. No session opens it: the link module checks a one-time code or the program's own key.
import { LINK_PATH } from "@cortex/shared";
import { Hono } from "hono";
import { upgradeWebSocket } from "hono/bun";
import type { ApiDeps } from "./deps.ts";

export function linkRoutes(o: ApiDeps) {
  const app = new Hono();
  app.get(
    LINK_PATH.replace("/api", ""),
    upgradeWebSocket(() => {
      let socket: ReturnType<ApiDeps["link"]["accept"]> | null = null;
      return {
        onOpen: (_e, ws) => void (socket = o.link.accept({ send: (m) => ws.send(m), close: () => ws.close() })),
        onMessage: (e) => socket?.receive(String(e.data)),
        onClose: () => socket?.closed(),
      };
    }),
  );
  return app;
}
