import { Hono } from "hono";
import { z } from "zod";
import { type SignedIn, signedIn } from "../auth/guard.ts";
import { openBox, openRunning } from "../boxes/live.ts";
import { knownBoxes } from "../boxes/store.ts";
import { installed, signInCommand, signOut } from "../engines/install.ts";
import { body } from "../http.ts";
import { accountFolder, type Kind, kinds } from "./kinds.ts";
import { listModels, type Offer } from "./models.ts";
import * as store from "./store.ts";

const newAccount = z.object({
  name: z.string().trim().min(1, "Give it a name").max(60),
  kind: z.enum(Object.keys(kinds) as [Kind, ...Kind[]]),
  url: z
    .union([z.literal(""), z.url("Enter a full address, starting with http")])
    .refine((url) => !/[?#]/.test(url), "Enter the address without ? or #")
    .default(""),
  key: z.string().trim().default(""),
  install: z.string().trim().default(""),
  command: z.string().trim().default(""),
  sign_in: z.string().trim().default(""),
});

export const accounts = new Hono<SignedIn>()
  .use(signedIn)
  .get("/accounts", (c) =>
    // The key stays here. The page only learns whether there is one.
    c.json(
      store
        .listAccounts(c.var.user.id)
        .map(({ key, user_id, offer, ...account }) => ({ ...account, hasKey: Boolean(key) })),
    ),
  )
  /** What the computer that Cortex runs on is called from here, for a model server on it. */
  .get("/computer", (c) => c.json({ host: process.env.CORTEX_COMPUTER ?? "localhost" }))
  .post("/accounts", body(newAccount), async (c) => {
    const input = c.req.valid("json");
    if (input.kind === "anthropic") input.url ||= "https://api.anthropic.com";
    if (input.kind === "agent" && !input.command) return c.json({ error: "Enter what starts it" }, 400);
    if (!kinds[input.kind].inBox) {
      if (!input.url) return c.json({ error: "Enter an address" }, 400);
      await listModels({ ...input, id: "", user_id: "", created_at: 0, offer: null, reviewer: "" }, noBox); // fails if the key or address is wrong
    }
    const { id } = store.addAccount(c.var.user.id, input);
    return c.json({ id });
  })
  .put(
    "/accounts/:id",
    body(newAccount.omit({ kind: true }).extend({ reviewer: z.string().default("") })),
    async (c) => {
      const { url, key, ...rest } = c.req.valid("json");
      const account = store.findAccount(c.var.user.id, c.req.param("id"));
      if (!account) return c.json({ error: "That account was removed" }, 404);
      const changed = { ...account, ...rest, url: url || account.url, key: key || account.key };
      if (changed.url !== account.url || key) await listModels(changed, noBox); // fails if one is wrong
      store.changeAccount(changed);
      return c.json({});
    },
  )
  .delete("/accounts/:id", (c) => {
    const id = c.req.param("id");
    const { user } = c.var;
    if (!store.findAccount(user.id, id)) return c.json({});
    store.deleteAccount(user.id, id);
    // Its sign-in and the agent's own files, in every box that runs.
    openRunning(user.id, knownBoxes(user.id))
      .then((boxes) => Promise.all(boxes.map((box) => box.run(`rm -rf ${accountFolder(id)}`))))
      .catch(() => {});
    return c.json({});
  })
  .get("/accounts/:id/models", async (c) => {
    const account = store.findAccount(c.var.user.id, c.req.param("id"));
    if (!account) return c.json({ error: "That account was removed" }, 404);
    const box = c.req.query("box");
    if (!kinds[account.kind].inBox) return c.json(await listModels(account, noBox));
    if (box) {
      const offer = await listModels(account, () => openBox(c.var.user.id, box));
      store.saveOffer(account.id, offer);
      return c.json(offer);
    }
    if (!account.offer) return c.json({ error: "Open its models in a box once" }, 404);
    return c.json(JSON.parse(account.offer) as Offer);
  })
  /** What to run in a box's terminal to get an account ready there. */
  .get("/accounts/:id/sign-in/:box", async (c) => {
    const account = store.findAccount(c.var.user.id, c.req.param("id"));
    if (!account) return c.json({ error: "That account was removed" }, 404);
    const { engine } = kinds[account.kind];
    if (engine !== "agent") await installed(await openBox(c.var.user.id, c.req.param("box")), engine);
    return c.json({ command: signInCommand(account) });
  })
  .post("/accounts/:id/sign-out/:box", async (c) => {
    const account = store.findAccount(c.var.user.id, c.req.param("id"));
    if (!account) return c.json({ error: "That account was removed" }, 404);
    await signOut(account, await openBox(c.var.user.id, c.req.param("box")));
    return c.json({});
  });

const noBox = () => Promise.reject(new Error("Choose a box first"));
