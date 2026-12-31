// A terminal in a box, for the page: what is typed goes in, what the shell prints comes out.
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { parse } from "hono/utils/cookie";
import type { ClientChannel } from "ssh2";
import { type WebSocket, WebSocketServer } from "ws";
import { cookieName } from "../auth/guard.ts";
import { userForToken } from "../auth/users.ts";
import { quote } from "../engines/process.ts";
import { openBox } from "./live.ts";

const sockets = new WebSocketServer({ noServer: true });

/** A shell that goes on while nobody looks, such as after a reload or while a phone sleeps. */
type Shell = { channel: ClientChannel; shown: Buffer[]; size: number; pages: Set<WebSocket> };

/** By user, box, owner and number. The owner is a session, or "box" for the box itself. */
const shells = new Map<string, Promise<Shell>>();

/** Of what a shell printed, this much is shown again to a page that comes back. */
const keptBytes = 500_000;

export const listTerminals = (userId: string, box: string, owner: string) =>
  [...shells.keys()]
    .filter((key) => key.startsWith(`${userId}/${box}/${owner}/`))
    .map((key) => Number(key.split("/")[3]))
    .sort((a, b) => a - b);

export async function endTerminal(userId: string, box: string, owner: string, number: string) {
  (await shells.get(`${userId}/${box}/${owner}/${number}`))?.channel.close();
}

/** Gives the shell of that name, and starts it if there is none. */
function findShell(key: string, start: () => Promise<ClientChannel>) {
  const running = shells.get(key);
  if (running) return running;
  const starting = start().then((channel) => {
    const shell: Shell = { channel, shown: [], size: 0, pages: new Set() };
    channel.on("data", (bytes: Buffer) => {
      shell.shown.push(bytes);
      shell.size += bytes.length;
      while (shell.size > keptBytes && shell.shown.length > 1) shell.size -= shell.shown.shift()!.length;
      for (const page of shell.pages) page.send(bytes);
    });
    channel.on("close", () => {
      shells.delete(key);
      for (const page of shell.pages) page.close(1000);
    });
    return shell;
  });
  shells.set(key, starting);
  starting.catch(() => shells.delete(key));
  return starting;
}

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
      const query = url.searchParams;
      const size = { cols: Number(query.get("cols")) || 80, rows: Number(query.get("rows")) || 24 };
      const key = `${user.id}/${box}/${query.get("owner") ?? "box"}/${Number(query.get("number"))}`;
      const shell = await findShell(key, async () => {
        const live = await openBox(user.id, box);
        const env = Object.entries(live.env()).map(([name, value]) => quote(`${name}=${value}`));
        const folder = quote(query.get("folder") ?? "/home/dev");
        return live.start(`cd ${folder} 2>/dev/null; exec env ${env.join(" ")} "$SHELL" -l`, size);
      });
      page.send(Buffer.concat(shell.shown));
      shell.pages.add(page);
      shell.channel.setWindow(size.rows, size.cols, 0, 0);
      page.on("message", (data) => {
        const message = JSON.parse(String(data)) as { keys?: string; cols?: number; rows?: number };
        if (message.keys) shell.channel.write(message.keys);
        if (message.cols && message.rows) shell.channel.setWindow(message.rows, message.cols, 0, 0);
      });
      page.on("close", () => shell.pages.delete(page));
    } catch (error) {
      page.close(1011, (error as Error).message.slice(0, 120));
    }
  });
}
