// A terminal in a box, for the page: what is typed goes in, what the shell prints comes out.
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { parse } from "hono/utils/cookie";
import { WebSocketServer } from "ws";
import { cookieName } from "../auth/guard.ts";
import { userForToken } from "../auth/users.ts";
import { quote } from "../engines/process.ts";
import { openBox } from "./live.ts";

const sockets = new WebSocketServer({ noServer: true });

/** Handles /api/boxes/<box>/terminal. The page sends {keys} and {cols, rows}. */
export function answerUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer) {
  const url = new URL(request.url ?? "", "http://cortex");
  const box = /^\/api\/boxes\/([a-z0-9-]+)\/terminal$/.exec(url.pathname)?.[1];
  const user = userForToken(parse(request.headers.cookie ?? "")[cookieName] ?? "", "login");
  // A page of another site can open a socket here with the user's cookie, so its address must be ours.
  const origin = request.headers.origin && new URL(request.headers.origin).host;
  if (!box || !user || origin !== request.headers.host) return socket.destroy();

  sockets.handleUpgrade(request, socket, head, async (page) => {
    try {
      const size = (name: string, usual: number) => Number(url.searchParams.get(name)) || usual;
      const live = await openBox(user.id, box);
      const env = Object.entries(live.env()).map(([name, value]) => quote(`${name}=${value}`));
      const folder = quote(url.searchParams.get("folder") ?? "/home/dev");
      const command = `cd ${folder} 2>/dev/null; exec env ${env.join(" ")} "$SHELL" -l`;
      const shell = await live.start(command, { cols: size("cols", 80), rows: size("rows", 24) });
      shell.on("data", (bytes: Buffer) => page.send(bytes));
      shell.on("close", () => page.close());
      page.on("message", (data) => {
        const message = JSON.parse(String(data)) as { keys?: string; cols?: number; rows?: number };
        if (message.keys) shell.write(message.keys);
        if (message.cols && message.rows) shell.setWindow(message.rows, message.cols, 0, 0);
      });
      page.on("close", () => shell.end());
    } catch (error) {
      page.close(1011, (error as Error).message.slice(0, 120));
    }
  });
}
