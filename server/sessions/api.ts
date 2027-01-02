import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { z } from "zod";
import { findAccount } from "../accounts/store.ts";
import { type SignedIn, signedIn } from "../auth/guard.ts";
import { checkTarget, openBox, openRunning } from "../boxes/live.ts";
import { watchBrowser } from "../boxes/watch.ts";
import { changed } from "../changes.ts";
import { getSetting, setSetting } from "../db.ts";
import { body } from "../http.ts";
import { answerApproval } from "../tools/approvals.ts";
import { answer, answerQuestion } from "./asking.ts";
import type { Defaults } from "./defaults.ts";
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
  agent_mode: z.string().nullish(),
  mode: z.enum(["ask", "auto"]),
  effort: z.string().nullish(),
});

/** Where a new session works. */
export const place = {
  box: z.string().min(1, "Choose a box"),
  folder: z.string().startsWith("/", "Choose a folder"),
};

export const defaults = z.object({
  model: z.object({ account_id: z.string(), model: z.string(), agent_mode: z.string().nullish() }).optional(),
  mode: z.enum(["ask", "auto"]).optional(),
});

const noAccount = { error: "That account was removed. Choose another model." };

/** Only the owner of a session reaches it. To anyone else it does not exist. */
const ownSession = createMiddleware<{ Variables: SignedIn["Variables"] & { session: store.Session } }>(
  async (c, next) => {
    const session = store.findSession(c.req.param("id") ?? "");
    if (session?.user_id !== c.var.user.id) return c.json({ error: "That session no longer exists" }, 404);
    c.set("session", session);
    await next();
  },
);

/** Deletes the copies for undoing in the box. It is not worth starting a box that is stopped: they stay until the box is deleted. */
function deleteCopies({ id, user_id, box }: store.Session) {
  openRunning(user_id, [box])
    .then((boxes) => Promise.all(boxes.map((box) => deleteSnapshots(box, id))))
    .catch(() => {});
}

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
        ...place,
      }),
    ),
    (c) => {
      const { text, key, ...input } = c.req.valid("json");
      const sent = store.findSent(c.var.user.id, key);
      if (sent) return c.json({ id: sent });
      if (!findAccount(c.var.user.id, input.account_id)) return c.json(noAccount, 404);
      const session = store.addSession({
        ...input,
        user_id: c.var.user.id,
        title: store.titleFrom(text),
      });
      runs.sendMessage(session.id, text, { key });
      return c.json({ id: session.id });
    },
  )
  .get("/defaults", (c) => c.json(getSetting<Defaults>(c.var.user.id, "defaults") ?? {}))
  .put("/defaults", body(defaults), (c) => {
    setSetting(c.var.user.id, "defaults", c.req.valid("json"));
    changed(c.var.user.id, "defaults");
    return c.json({});
  })
  .use("/sessions/:id/*", ownSession)
  .get("/sessions/:id/browser", (c) => watchBrowser(c, c.var.session))
  .get("/sessions/:id/reports", (c) => c.json(store.reportsOf(c.var.session.id)))
  .get("/sessions/:id/items", (c) => c.json(store.listItems(c.var.session.id)))
  .patch("/sessions/:id", body(settings.partial()), async (c) => {
    const input = c.req.valid("json");
    if (input.account_id && !findAccount(c.var.user.id, input.account_id)) return c.json(noAccount, 404);
    const { id, account_id, model } = c.var.session;
    // Another model can have other efforts.
    const another = (input.account_id ?? account_id) !== account_id || (input.model ?? model) !== model;
    if (another) store.forgetReports(id, "efforts");
    store.updateSession(id, { ...(another && { effort: null }), ...input });
    return c.json({});
  })
  .post("/sessions/:id/seen", (c) => {
    if (!c.var.session.seen) store.updateSession(c.var.session.id, { seen: 1 });
    return c.json({});
  })
  .post("/sessions/:id/archive", body(z.object({ archived: z.boolean() })), async (c) => {
    await runs.closeIfOpen(c.var.session.id);
    store.updateSession(c.var.session.id, { archived: Number(c.req.valid("json").archived), seen: 1 });
    return c.json({});
  })
  .post("/sessions/:id/move", body(z.object({ to: z.string() })), async (c) => {
    const { session } = c.var;
    const { to } = c.req.valid("json");
    await checkTarget(session.user_id, session.box, to);
    await runs.stopSession(session.id);
    store.forgetConversation(session.id, { box: to });
    store.forgetSnapshots(session.id);
    store.addItem(session.id, { type: "note", data: { text: `Moved from ${session.box} to ${to}.` } });
    deleteCopies(session);
    return c.json({});
  })
  .delete("/sessions/:id", async (c) => {
    const { session } = c.var;
    await runs.stopSession(session.id);
    store.deleteSession(session.id);
    deleteCopies(session);
    return c.json({});
  })
  .post("/sessions/:id/messages", body(z.object({ text, key })), (c) => {
    const { text, key } = c.req.valid("json");
    if (!store.findSent(c.var.user.id, key)) runs.sendMessage(c.var.session.id, text, { key });
    return c.json({});
  })
  .post("/sessions/:id/carry-on", async (c) => {
    await runs.closeIfOpen(c.var.session.id);
    runs.carryOn(c.var.session.id);
    return c.json({});
  })
  .post("/sessions/:id/stop", async (c) => {
    await runs.stopForUser(c.var.session.id);
    return c.json({});
  })
  .post(
    "/sessions/:id/edit",
    body(z.object({ item: z.number(), text, key, undoFiles: z.boolean() })),
    async (c) => {
      const { item, ...edited } = c.req.valid("json");
      if (!store.findSent(c.var.user.id, edited.key)) await runs.editMessage(c.var.session.id, item, edited);
      return c.json({});
    },
  )
  .post(
    "/sessions/:id/approvals/:item",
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
  .post("/sessions/:id/questions/:item", body(answer), (c) => {
    const item = store.getItem(Number(c.req.param("item")));
    if (item.session_id !== c.var.session.id || item.type !== "question")
      return c.json({ error: "That is no longer in the chat" }, 404);
    answerQuestion(item, c.req.valid("json").values);
    return c.json({});
  })
  .get("/sessions/:id/changes", async (c) => {
    const { id, box, folder } = c.var.session;
    const first = store.listItems(id).find((item) => item.type === "user" && item.data.snapshot);
    const snapshot = first?.type === "user" && first.data.snapshot;
    if (!snapshot) return c.json({ diff: "" });
    return c.json({ diff: await changesSince(await openBox(c.var.user.id, box), folder, snapshot) });
  })
  /** The chat to keep or send: Markdown, with or without the steps, or everything for finding a problem. */
  .get("/sessions/:id/export", (c) => {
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
    const markdown = `# ${session.title}\n\n${transcript(items, c.req.query("steps") === "true" ? "full" : "none")}\n`;
    return c.body(markdown, 200, file(`${session.title}.md`, "text/markdown; charset=utf-8"));
  });
