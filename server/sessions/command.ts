// What the scripts that Cortex puts in a box ask of it: "cortex" lists the box's sessions and opens one in the
// terminal, and git has its commits signed.
import { Hono } from "hono";
import { keysFor } from "../boxes/git.ts";
import { signWithGpg } from "../boxes/gpg.ts";
import { boxForToken, isOpen, openRunning } from "../boxes/live.ts";
import { busyWith, openInTerminal } from "./runs.ts";
import { boxesInUse, findSession, listSessions } from "./store.ts";

/** Plain text, because shell scripts read it. */
export const commandApi = new Hono<{ Variables: { box: { userId: string; name: string } } }>()
  .use(async (c, next) => {
    const box = boxForToken((c.req.header("authorization") ?? "").replace(/^Bearer /, ""));
    if (!box) return c.text("Cortex does not know this box. Run cortex again in a moment.", 401);
    c.set("box", box);
    await next();
  })
  .get("/sessions", (c) => {
    const { userId, name } = c.var.box;
    const sessions = listSessions(userId).filter(({ box, archived }) => box === name && !archived);
    // A title must not be able to steer the terminal.
    return c.text(sessions.map(({ id, title }) => `${id}\t${title.replace(/\p{Cc}/gu, " ")}`).join("\n"));
  })
  .use("/sessions/:id", async (c, next) => {
    const { userId, name } = c.var.box;
    const session = findSession(c.req.param("id"));
    if (session?.user_id !== userId || session.box !== name)
      return c.text("This box has no such session.", 404);
    await next();
  })
  .get("/sessions/:id", (c) => c.text(busyWith(c.req.param("id"))))
  .post("/sessions/:id", async (c) =>
    c.text(await openInTerminal(c.req.param("id"), c.req.query("stop") !== undefined)),
  )
  .post("/sign", async (c) => {
    const key = keysFor(c.var.box.userId, c.var.box.name).signer;
    if (key?.type !== "gpg") return c.text("Signing with GPG is off in Cortex.", 403);
    return c.text(await signWithGpg(key, new Uint8Array(await c.req.arrayBuffer())));
  })
  .onError((error, c) => c.text(error.message, 409));

/** Keeps Cortex connected to the boxes that have sessions, so that the command works whenever the box runs. */
export function startCommand() {
  const asking = new Set<string>(); // users whose pouch has not answered yet: asking again would make it slower
  const connect = () => {
    for (const [userId, boxes] of boxesInUse()) {
      const missing = boxes.filter((box) => !isOpen(userId, box));
      if (missing.length === 0 || asking.has(userId)) continue;
      asking.add(userId);
      // A failure is tried again soon. Whatever needs the box in the meantime says itself what is wrong.
      openRunning(userId, missing)
        .catch(() => {})
        .finally(() => asking.delete(userId));
    }
  };
  connect();
  setInterval(connect, 20_000);
}
