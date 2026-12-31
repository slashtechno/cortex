// A terminal in a box, for quick commands from the page. Its shell ends when the page closes it.
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { parse } from "hono/utils/cookie";
import { WebSocketServer } from "ws";
import { cookieName } from "../auth/guard.ts";
import { userForToken } from "../auth/users.ts";
import { openBox } from "./live.ts";
import { home, quote } from "./shell.ts";

const sockets = new WebSocketServer({ noServer: true });

/** Handles /api/boxes/<box>/terminal. The page sends {keys} and {cols, rows}, and gets what the shell prints. */
export function answerTerminal(request: IncomingMessage, socket: Duplex, head: Buffer) {
  const url = new URL(request.url ?? "", "http://cortex");
  const box = /^\/api\/boxes\/([a-z0-9-]+)\/terminal$/.exec(url.pathname)?.[1];
  const user = userForToken(parse(request.headers.cookie ?? "")[cookieName] ?? "", "login");
  // A page of another site can open a socket here with the user's cookie, so its address must be ours.
  const origin = request.headers.origin && new URL(request.headers.origin).host;
  if (!box || !user || origin !== request.headers.host) return socket.destroy();

  sockets.handleUpgrade(request, socket, head, async (page) => {
    try {
      const live = await openBox(user.id, box);
      const env = Object.entries(live.env()).map(([name, value]) => quote(`${name}=${value}`));
      const folder = quote(url.searchParams.get("folder") ?? home);
      const shell = await live.start(`cd ${folder} 2>/dev/null; exec env ${env.join(" ")} "$SHELL" -l`, {
        cols: Number(url.searchParams.get("cols")) || 80,
        rows: Number(url.searchParams.get("rows")) || 24,
      });
      shell.on("data", (bytes: Buffer) => page.send(bytes));
      let ended = false; // or else the line to the box broke
      shell.on("exit", () => {
        ended = true;
      });
      shell.on("close", () => page.close(ended ? 1000 : 1011));
      page.on("message", (data) => {
        const message = JSON.parse(String(data)) as { keys?: string; cols?: number; rows?: number };
        if (message.keys) shell.write(message.keys);
        if (message.cols && message.rows) shell.setWindow(message.rows, message.cols, 0, 0);
      });
      page.on("close", () => shell.close());
      if (page.readyState !== page.OPEN) shell.close(); // the page left while the shell started
    } catch (error) {
      page.close(1011, (error as Error).message.slice(0, 120));
    }
  });
}
