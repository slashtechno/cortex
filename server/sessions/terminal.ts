// What "cortex" in a terminal of a box asks of Cortex: the sessions of that box, and the same live chat as on the page.
// What shows them is boxes/chat.tsx.
import { Hono } from "hono";
import { stream } from "hono/streaming";
import { z } from "zod";
import { address } from "../address.ts";
import { boxForToken } from "../boxes/live.ts";
import { choicesOf } from "../boxes/store.ts";
import { type Change, changes } from "../changes.ts";
import { getSetting } from "../db.ts";
import type { Reports } from "../engines/engine.ts";
import { body } from "../http.ts";
import { answer, answerQuestion } from "./asking.ts";
import { type Defaults, startWith } from "./defaults.ts";
import type { Item } from "./items.ts";
import { sendMessage, stopForUser } from "./runs.ts";
import {
  addSession,
  findSent,
  findSession,
  getItem,
  listItems,
  listSessions,
  reportsOf,
  type Session,
  titleFrom,
} from "./store.ts";

type Box = NonNullable<ReturnType<typeof boxForToken>>;

/** What the terminal is told while it shows a chat. */
export type Told =
  | { session: Session; link: string }
  | { reports: Partial<Reports> }
  | { item: Item }
  | { note: string }
  | { alive: true };

const text = z.string().trim().min(1);
const key = z.string().min(1); // the same when it is sent again, so that it does not arrive twice

export const terminalApi = new Hono<{ Variables: { box: Box; session: Session } }>()
  .use(async (c, next) => {
    const box = boxForToken((c.req.header("authorization") ?? "").replace(/^Bearer /, ""));
    if (!box) return c.text("Cortex does not know this box. Try again in a moment.", 401);
    c.set("box", box);
    await next();
  })
  .get("/sessions", (c) => {
    const { userId, name } = c.var.box;
    return c.json(listSessions(userId).filter((session) => session.box === name && !session.archived));
  })
  .post("/sessions", body(z.object({ text, key, folder: z.string().startsWith("/") })), (c) => {
    const { userId, name } = c.var.box;
    const { text, key, folder } = c.req.valid("json");
    const sent = ownSession(c.var.box, findSent(userId, key) ?? "");
    if (sent) return c.json(sent);
    const settings = getSetting<Defaults>(userId, "defaults") ?? {};
    const { model, mode } = startWith(settings, choicesOf(userId, name).start);
    if (!model) return c.text(`First choose what new sessions start with: ${address}/settings`, 409);
    const title = titleFrom(text);
    const session = addSession({ ...model, mode, box: name, folder, user_id: userId, title });
    sendMessage(session.id, text, { key, from: nameOf(c.var.box) });
    return c.json(session);
  })
  .use("/sessions/:id/*", async (c, next) => {
    const session = ownSession(c.var.box, c.req.param("id"));
    if (!session) return c.text("This box has no such session.", 404);
    c.set("session", session);
    await next();
  })
  .post("/sessions/:id/messages", body(z.object({ text, key })), (c) => {
    const { text, key } = c.req.valid("json");
    if (!findSent(c.var.box.userId, key))
      sendMessage(c.var.session.id, text, { key, from: nameOf(c.var.box) });
    return c.json({});
  })
  .post("/sessions/:id/questions/:item", body(answer), (c) => {
    const item = getItem(Number(c.req.param("item")));
    if (item.session_id !== c.var.session.id || item.type !== "question")
      return c.text("No such question.", 404);
    answerQuestion(item, c.req.valid("json").values);
    return c.json({});
  })
  .post("/sessions/:id/stop", async (c) => {
    await stopForUser(c.var.session.id);
    return c.json({});
  })
  /** The last messages, or those from a row on, and then whatever changes, each as a line of JSON. */
  .get("/sessions/:id/live", (c) =>
    stream(c, async (stream) => {
      const { box } = c.var;
      const { id } = c.var.session;
      const tell = (told: Told) => stream.writeln(JSON.stringify(told));
      const tellSession = () => {
        const session = ownSession(box, id);
        if (session) tell({ session, link: `${address}/session/${id}` });
        else stream.close(); // deleted, or moved to another box
      };
      const follow = (userId: string, change: Change) => {
        if (userId !== box.userId) return;
        if ("item" in change) {
          if (change.item.session_id === id) tell(change);
        } else if (change.list === "sessions") tellSession();
        else if (change.list === `reports/${id}`) tell({ reports: reportsOf(id) });
        else if (change.list === `items/${id}`)
          tell({ note: "An earlier message was changed on the page. The chat goes on from there." });
      };
      changes.on("change", follow);
      tellSession(); // first, because it says whether the last row can still change
      tell({ reports: reportsOf(id) });
      const items = listItems(id);
      const lastMessages = items.filter(({ type }) => type === "user").slice(-3);
      const from = Number(c.req.query("from")) || (lastMessages[0]?.id ?? 0);
      if (!c.req.query("from") && items[0] && items[0].id < from)
        tell({ note: "What was said before this is on the page." });
      for (const item of items) if (item.id >= from) tell({ item });
      const over = Promise.withResolvers<void>();
      stream.onAbort(over.resolve);
      while (!stream.aborted && !stream.closed) {
        await Promise.race([stream.sleep(15_000), over.promise]);
        await tell({ alive: true }); // or a connection that died silently would stay
      }
      changes.off("change", follow);
    }),
  );

function ownSession({ userId, name }: Box, id: string) {
  const session = findSession(id);
  if (session?.user_id === userId && session.box === name) return session;
}

/** Any program in the box can write here, so a message says where it came from. */
const nameOf = ({ name }: Box) => `a terminal in ${name}`;
