// Where a program on the user's device connects, behind the same session and origin checks as the app.
import { LINK_PATH } from "@cortex/shared";
import { Hono, type Context } from "hono";
import { upgradeWebSocket } from "hono/bun";
import type { ApiDeps } from "./deps.ts";

export function linkRoutes(o: ApiDeps, device: (c: Context) => unknown) {
  const app = new Hono();
  app.get(
    LINK_PATH.replace("/api", ""),
    upgradeWebSocket((c) => {
      let socket: ReturnType<ApiDeps["link"]["accept"]> | null = null;
      return {
        onOpen: (_e, ws) => void (socket = o.link.accept({ send: (m) => ws.send(m), close: () => ws.close() }, () => !!device(c))),
        onMessage: (e) => socket?.receive(String(e.data)),
        onClose: () => socket?.closed(),
      };
    }),
  );
  return app;
}
