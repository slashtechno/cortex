import { Hono } from "hono";
import { z } from "zod";
import { type SignedIn, signedIn } from "../auth/guard.ts";
import { openBox, openRunning } from "../boxes/live.ts";
import { inAccount, installed, programs } from "../engines/install.ts";
import { body } from "../http.ts";
import { boxesInUse } from "../sessions/store.ts";
import { accountFolder, type Kind, kinds } from "./kinds.ts";
import { listModels } from "./models.ts";
import * as store from "./store.ts";

const newAccount = z.object({
  name: z.string().trim().min(1, "Give it a name").max(60),
  kind: z.enum(Object.keys(kinds) as [Kind, ...Kind[]]),
  url: z.union([z.literal(""), z.url("Enter a full address, starting with http")]).default(""),
  key: z.string().trim().default(""),
});

export const accounts = new Hono<SignedIn>()
  .use(signedIn)
  .get("/accounts", (c) =>
    // The key stays here. The page only learns whether there is one.
    c.json(
      store
        .listAccounts(c.var.user.id)
        .map(({ key, user_id, ...account }) => ({ ...account, hasKey: Boolean(key) })),
    ),
  )
  .post("/accounts", body(newAccount), async (c) => {
    const input = c.req.valid("json");
    if (input.kind === "anthropic") input.url ||= "https://api.anthropic.com";
    if (kinds[input.kind].signIn === null) {
      if (!input.url) return c.json({ error: "Enter an address" }, 400);
      await listModels({ ...input, id: "", user_id: "", created_at: 0 }, noBox); // fails if the key or address is wrong
    }
    const { id } = store.addAccount(c.var.user.id, input);
    return c.json({ id });
  })
  .put("/accounts/:id", body(newAccount.omit({ kind: true })), async (c) => {
    const { name, url, key } = c.req.valid("json");
    const account = store.getAccount(c.var.user.id, c.req.param("id"));
    if (!account) return c.json({ error: "That account was removed" }, 404);
    const changed = { ...account, name, url: url || account.url, key: key || account.key };
    if (changed.url !== account.url || key) await listModels(changed, noBox); // fails if one is wrong
    store.changeAccount(changed);
    return c.json({});
  })
  .delete("/accounts/:id", (c) => {
    const id = c.req.param("id");
    const { user } = c.var;
    if (!store.getAccount(user.id, id)) return c.json({});
    store.deleteAccount(user.id, id);
    // Its sign-in and the agent's own files, in every box that runs.
    openRunning(user.id, boxesInUse().get(user.id) ?? [])
      .then((boxes) => Promise.all(boxes.map((box) => box.run(`rm -rf ${accountFolder(id)}`))))
      .catch(() => {});
    return c.json({});
  })
  .get("/accounts/:id/models", async (c) => {
    const account = store.getAccount(c.var.user.id, c.req.param("id"));
    if (!account) return c.json({ error: "That account was removed" }, 404);
    const box = c.req.query("box");
    const open = box ? () => openBox(c.var.user.id, box) : noBox;
    return c.json(await listModels(account, open, Boolean(c.req.query("setUp"))));
  })
  /** What to run in a box's terminal to sign in to a plan there. */
  .get("/accounts/:id/sign-in/:box", async (c) => {
    const account = store.getAccount(c.var.user.id, c.req.param("id"));
    if (!account) return c.json({ error: "That account was removed" }, 404);
    const { signIn, engine } = kinds[account.kind];
    await installed(await openBox(c.var.user.id, c.req.param("box")), engine);
    const folder = `mkdir -p ${accountFolder(account.id)}`;
    return c.json({
      command: `${folder}; FX_NO_OPEN_BROWSER=1 ${inAccount(account)} ${programs[engine].path} ${signIn}`,
    });
  });

const noBox = () => Promise.reject(new Error("Choose a box first"));
