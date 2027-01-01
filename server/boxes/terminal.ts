// A terminal in a box, for quick commands from the page. Its shell ends when the page closes it.
import type { Context } from "hono";
import type { SignedIn } from "../auth/guard.ts";
import { onJson, openPageSocket } from "../sockets.ts";
import { openBox } from "./live.ts";
import { home, quote } from "./shell.ts";

/** The page sends {keys} and {cols, rows}, and gets what the shell prints. */
export function openTerminal(c: Context<SignedIn, "/boxes/:box/terminal">) {
  const { user } = c.var;
  const box = c.req.param("box");
  const { folder = home, cols, rows } = c.req.query();
  return openPageSocket(c, async (page) => {
    try {
      const live = await openBox(user.id, box);
      const env = Object.entries(live.env()).map(([name, value]) => quote(`${name}=${value}`));
      const shell = await live.start(
        `cd ${quote(folder)} 2>/dev/null; exec env ${env.join(" ")} "$SHELL" -l`,
        {
          cols: Number(cols) || 80,
          rows: Number(rows) || 24,
        },
      );
      shell.on("data", (bytes: Buffer) => page.send(bytes));
      let ended = false; // or else the line to the box broke
      shell.on("exit", () => {
        ended = true;
      });
      shell.on("close", () => page.close(ended ? 1000 : 1011));
      onJson<{ keys?: string; cols?: number; rows?: number }>(page, (message) => {
        if (message.keys) shell.write(message.keys);
        if (message.cols && message.rows) shell.setWindow(message.rows, message.cols, 0, 0);
      });
      page.on("close", () => shell.close());
      if (page.readyState !== page.OPEN) shell.close(); // the page left while the shell started
    } catch (error) {
      const reason = Buffer.from((error as Error).message).subarray(0, 120); // a socket takes 123 bytes, and throws at more
      page.close(1011, reason.toString());
    }
  });
}
