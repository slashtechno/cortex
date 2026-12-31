// A terminal in a box, for the page: what is typed goes in, what the shell prints comes out.
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { parse } from "hono/utils/cookie";
import { WebSocketServer } from "ws";
import { cookieName } from "../auth/guard.ts";
import { userForToken } from "../auth/users.ts";
import { quote } from "../engines/process.ts";
import { type LiveBox, openBox } from "./live.ts";

const sockets = new WebSocketServer({ noServer: true });

/** Of a session, or of the box itself when that is "box", and which one: "1a2b3c4d-2". */
export const terminalName = /^[a-z0-9]+-\d{1,3}$/;

/**
 * A shell with a name runs in tmux, so it goes on while nobody looks: after a reload, or when a phone sleeps.
 * tmux gets a server of its own here, and settings that make it unnoticeable.
 */
const inTmux = (name: string, env: string[]) => `tmux -L cortex -f /dev/null start-server \\; \
  set -g status off \\; set -g prefix None \\; set -g escape-time 0 \\; set -g history-limit 10000 \\; \
  set -g terminal-overrides ',xterm*:smcup@:rmcup@' \\; set -g terminal-features ',xterm*:RGB' \\; \
  new-session -A -s ${name} ${env.map((one) => `-e ${one}`).join(" ")} "$SHELL -l"`;

export async function listTerminals(box: LiveBox, owner: string) {
  const { out } = await box.run("tmux -L cortex list-sessions -F '#{session_name}'"); // fails when there are none
  const names = out.split("\n").filter((name) => name.startsWith(`${owner}-`));
  return names.map((name) => Number(name.split("-")[1])).sort((a, b) => a - b);
}

export const endTerminal = (box: LiveBox, name: string) =>
  box.run(`tmux -L cortex kill-session -t =${quote(name)}`);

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
      const name = url.searchParams.get("name") ?? "";
      const plain = `exec env ${env.join(" ")} "$SHELL" -l`;
      const command = terminalName.test(name)
        ? `cd ${folder} 2>/dev/null; if command -v tmux > /dev/null; then exec ${inTmux(name, env)}; fi; ${plain}`
        : `cd ${folder} 2>/dev/null; ${plain}`;
      const shell = await live.start(command, { cols: size("cols", 80), rows: size("rows", 24) });
      shell.on("data", (bytes: Buffer) => page.send(bytes));
      // Without an exit code, the connection was lost and the shell may still be there.
      shell.on("close", (code: number | null) => page.close(...(code == null ? [1012] : [1000])));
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
