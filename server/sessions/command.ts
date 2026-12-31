// What the scripts that Cortex puts in a box ask of it: "cortex" lists the box's sessions and opens one in the
// terminal, and git has its commits signed.
import { Hono } from "hono";
import { getGit } from "../boxes/git.ts";
import { signWithGpg } from "../boxes/gpg.ts";
import { boxForToken, openRunning } from "../boxes/live.ts";
import { openInTerminal } from "./runs.ts";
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
  .post("/sessions/:id", async (c) => {
    const { userId, name } = c.var.box;
    const session = findSession(c.req.param("id"));
    if (session?.user_id !== userId || session.box !== name)
      return c.text("This box has no such session.", 404);
    return c.text(await openInTerminal(session.id));
  })
  .post("/sign", async (c) => {
    const { userId } = c.var.box;
    const { on, sign } = getGit(userId);
    if (!on || sign !== "gpg") return c.text("Signing with GPG is off in Cortex.", 403);
    return c.text(await signWithGpg(userId, new Uint8Array(await c.req.arrayBuffer())));
  })
  .onError((error, c) => c.text(error.message, 409));

/** Keeps Cortex connected to the boxes that have sessions, so that the command works whenever the box runs. */
export function startCommand() {
  const connect = () => {
    // A failure is tried again soon. Whatever needs the box in the meantime says itself what is wrong.
    for (const [userId, boxes] of boxesInUse()) openRunning(userId, boxes).catch(() => {});
  };
  connect();
  setInterval(connect, 20_000);
}
