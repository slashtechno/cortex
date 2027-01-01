import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { z } from "zod";
import { getAccount } from "../accounts/store.ts";
import { type SignedIn, signedIn } from "../auth/guard.ts";
import { openBox } from "../boxes/live.ts";
import { home } from "../boxes/shell.ts";
import { body } from "../http.ts";
import { answerApproval } from "../tools/approvals.ts";
import * as runs from "./runs.ts";
import { changesSince, deleteSnapshots } from "./snapshots.ts";
import * as store from "./store.ts";
import { transcript } from "./transcript.ts";

const text = z.string().trim().min(1, "Write a message");
/** The page's own name for a message, so that one sent again after a lost answer is not done twice. */
const key = z.string().min(1);
const settings = z.object({
  title: z.string().trim().min(1, "Give it a name").max(200),
  model: z.string().min(1, "Choose a model"),
  account_id: z.string().min(1, "Choose a model"),
  mode: z.enum(["strict", "auto"]),
});

const browserFolder = (id: string) => `${home}/.cortex/pictures/cortex-${id}`;

const noAccount = { error: "That account was removed. Choose another model." };

/** Only the owner of a session reaches it. To anyone else it does not exist. */
const ownSession = createMiddleware<{ Variables: SignedIn["Variables"] & { session: store.Session } }>(
  async (c, next) => {
    const session = store.listSessions(c.var.user.id).find(({ id }) => id === c.req.param("id"));
    if (!session) return c.json({ error: "That session no longer exists" }, 404);
    c.set("session", session);
    await next();
  },
);

export const sessions = new Hono<SignedIn>()
  .use(signedIn)
  .get("/sessions", (c) => c.json(store.listSessions(c.var.user.id)))
  .get("/search", (c) => c.json(store.searchSessions(c.var.user.id, c.req.query("words") ?? "").slice(0, 50)))
  .post(
    "/sessions",
    body(
      settings.omit({ title: true }).extend({
        text,
        key,
        box: z.string().min(1, "Choose a box"),
        folder: z.string().startsWith("/", "Choose a folder"),
      }),
    ),
    (c) => {
      const { text, key, ...input } = c.req.valid("json");
      const sent = store.findSent(c.var.user.id, key);
      if (sent) return c.json({ id: sent });
      if (!getAccount(c.var.user.id, input.account_id)) return c.json(noAccount, 404);
      const session = store.addSession({
        ...input,
        user_id: c.var.user.id,
        title: store.titleFrom(text),
      });
      runs.sendMessage(session.id, text, { key });
      return c.json({ id: session.id });
    },
  )
  .use("/sessions/:id/*", ownSession)
  .get("/sessions/:id/items", ownSession, (c) => c.json(store.listItems(c.var.session.id)))
  .patch("/sessions/:id", ownSession, body(settings.partial()), (c) => {
    const input = c.req.valid("json");
    if (input.account_id && !getAccount(c.var.user.id, input.account_id)) return c.json(noAccount, 404);
    if (input.account_id && c.var.session.terminal !== null)
      return c.json({ error: "It is open in a terminal. Leave it there first." }, 409);
    // Another account can mean another agent, which cannot open this conversation: it gets the chat as text.
    const moved = input.account_id && input.account_id !== c.var.session.account_id;
    store.updateSession(c.var.session.id, { ...input, ...(moved && { agent_id: null, agent_point: null }) });
    return c.json({});
  })
  .post("/sessions/:id/seen", ownSession, (c) => {
    if (!c.var.session.seen) store.updateSession(c.var.session.id, { seen: 1 });
    return c.json({});
  })
  .post("/sessions/:id/archive", ownSession, body(z.object({ archived: z.boolean() })), (c) => {
    store.updateSession(c.var.session.id, { archived: Number(c.req.valid("json").archived), seen: 1 });
    return c.json({});
  })
  .delete("/sessions/:id", ownSession, async (c) => {
    const { id, box } = c.var.session;
    await runs.stopSession(id);
    store.deleteSession(id);
    // The box may be stopped or gone. Then its copies and pictures go when it does.
    openBox(c.var.user.id, box)
      .then(async (connection) => {
        await deleteSnapshots(connection, id);
        await connection.run(`rm -rf ${browserFolder(id)}`);
      })
      .catch(() => {});
    return c.json({});
  })
  .post("/sessions/:id/messages", ownSession, body(z.object({ text, key })), (c) => {
    const { text, key } = c.req.valid("json");
    if (!store.findSent(c.var.user.id, key)) runs.sendMessage(c.var.session.id, text, { key });
    return c.json({});
  })
  .post("/sessions/:id/carry-on", ownSession, (c) => {
    runs.carryOn(c.var.session.id);
    return c.json({});
  })
  .post("/sessions/:id/stop", ownSession, async (c) => {
    await runs.stopSession(c.var.session.id);
    return c.json({});
  })
  .post(
    "/sessions/:id/edit",
    ownSession,
    body(z.object({ item: z.number(), text, undoFiles: z.boolean() })),
    async (c) => {
      const { item, text, undoFiles } = c.req.valid("json");
      await runs.editMessage(c.var.session.id, item, text, undoFiles);
      return c.json({});
    },
  )
  .post(
    "/sessions/:id/approvals/:item",
    ownSession,
    body(z.object({ allowed: z.boolean(), always: z.boolean().optional() })),
    async (c) => {
      const item = store.getItem(Number(c.req.param("item")));
      if (item.session_id !== c.var.session.id)
        return c.json({ error: "That is no longer in the chat" }, 404);
      const { allowed, always } = c.req.valid("json");
      await answerApproval(item, allowed, always);
      return c.json({});
    },
  )
  .get("/sessions/:id/changes", ownSession, async (c) => {
    const { id, box, folder } = c.var.session;
    const first = store.listItems(id).find((item) => item.type === "user" && item.data.snapshot);
    const snapshot = first?.type === "user" && first.data.snapshot;
    if (!snapshot) return c.json({ diff: "" });
    return c.json({ diff: await changesSince(await openBox(c.var.user.id, box), id, folder, snapshot) });
  })
  /**
   * What the agent did in the box's browser. Each step has a picture in the folder: see boxes/browser.sh. While it
   * works, this also takes one of the page as it is now, so asking again and again shows it live.
   */
  .get("/sessions/:id/browser", ownSession, async (c) => {
    const { id, box: name, working } = c.var.session;
    const folder = browserFolder(id);
    const box = await openBox(c.var.user.id, name);
    const { out } = await box.run(`cat ${folder}/steps 2>/dev/null`);
    const steps = out
      .split("\n")
      .filter(Boolean)
      .map((line) => line.split("\t"))
      .map(([time, command = ""]) => ({ time: Number(time), command }));
    const look = `BROWSER_OF=cortex-${id} bash -lc '~/.local/bin/cortex browser screenshot --filename=${folder}/now.jpg'`;
    const live = steps.length > 0 && Boolean(working) && (await box.run(look)).code === 0;
    return c.json({ folder, steps, live });
  })
  /** The chat to keep or send: Markdown, with or without the steps, or everything for finding a problem. */
  .get("/sessions/:id/export", ownSession, (c) => {
    const { session } = c.var;
    const items = store.listItems(session.id);
    const file = (name: string, type: string) => ({
      "content-type": type,
      "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
    });
    if (c.req.query("format") === "json")
      return c.body(
        JSON.stringify({ session, items }, null, 2),
        200,
        file(`${session.title}.json`, "application/json"),
      );
    const markdown = `# ${session.title}\n\n${transcript(items, { steps: c.req.query("steps") === "true" })}\n`;
    return c.body(markdown, 200, file(`${session.title}.md`, "text/markdown; charset=utf-8"));
  });
