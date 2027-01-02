import { randomUUID } from "node:crypto";
import { Hono } from "hono";
import { z } from "zod";
import { type SignedIn, signedIn } from "../auth/guard.ts";
import { body } from "../http.ts";
import { disconnect, extensionZip, isConnected } from "./browser.ts";
import { loadCalendar } from "./calendar.ts";
import { withMail } from "./mail/account.ts";
import { finishSignIn, loadTools, NeedsSignIn, startSignIn } from "./mcp.ts";
import * as store from "./store.ts";
import { prefixOf, toolsOf } from "./tools.ts";

const name = z.string().trim().min(1, "Give it a name").max(24);
const secret = z.string().trim().min(1, "Enter the password");
const host = (example: string) =>
  z
    .string()
    .trim()
    .regex(/^[\w.-]+(:\d+)?$/, `Enter a server such as ${example}`);

const newConnection = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("browser"), name }),
  z.object({ kind: z.literal("calendar"), name, link: z.url("Paste the whole link") }),
  z.object({
    kind: z.literal("mcp"),
    name,
    url: z.url("Enter the whole address, starting with https"),
    secret: z.string().trim().default(""),
    client_id: z.string().trim().default(""),
    client_secret: z.string().trim().default(""),
    redirect: z.url(),
  }),
  z.object({
    kind: z.literal("mail"),
    name,
    secret,
    imap: host("imap.example.com"),
    smtp: host("smtp.example.com"),
    address: z.email("Enter an email address"),
    sender: z.string().trim().default(""),
    user: z.string().trim().default(""),
  }),
]);

const change = z.object({
  name,
  secret: secret.optional(),
  sender: z.string().trim().optional(),
  folders: z.array(z.string()).nullable().optional(),
  rules: z.record(z.string(), z.enum(["off", "ask", "allow"])),
});

/** What the page shows. A password or a calendar's link stays here. */
function shown(connection: store.Connection) {
  const { id, name, kind, rules, data } = connection;
  const tools = toolsOf(connection).map(({ name, asks, allowed, exception }) => {
    const usual: store.Rule = !asks || allowed ? "allow" : "ask";
    return { name, exception, reads: !asks, usual, rule: rules[name] ?? usual };
  });
  const mail = kind === "mail" ? { address: data.address, sender: data.sender, folders: data.folders } : null;
  const mcp =
    kind === "mcp"
      ? {
          url: data.url,
          signsIn: Boolean(data.oauth.redirect), // else it takes a token, or anybody
          signedIn: Boolean(data.oauth.tokens),
        }
      : null;
  const browser = kind === "browser" ? { connected: isConnected(id) } : null;
  return { id, name, kind, tools, mail, mcp, browser };
}

/** Fails if the password or link is wrong. */
async function check({ kind, data }: store.Connection | store.NewConnection) {
  if (kind === "mail") await withMail(data, async () => {});
  if (kind === "calendar") await loadCalendar(data.secret);
}

/** Lists a server's tools, or gives the page to sign in on first. */
async function openMcp(userId: string, id: string, redirect: string): Promise<string | undefined> {
  const connection = store.getConnection(userId, id);
  if (connection.kind !== "mcp") return;
  try {
    await loadTools(connection);
  } catch (error) {
    if (!(error instanceof NeedsSignIn) || connection.data.secret) throw error;
    return startSignIn(userId, id, redirect);
  }
}

function checkName(userId: string, name: string, id?: string) {
  if (!prefixOf(name)) throw new Error("Include a letter from A to Z or a digit in the name");
  const taken = store
    .listConnections(userId)
    .some((one) => one.id !== id && prefixOf(one.name) === prefixOf(name));
  if (taken) throw new Error("Another connection has that name");
}

export const connections = new Hono<SignedIn>()
  .use(signedIn)
  .get("/connections", (c) => c.json(store.listConnections(c.var.user.id).map(shown)))
  .post("/connections", body(newConnection), async (c) => {
    const { name, ...given } = c.req.valid("json");
    checkName(c.var.user.id, name);
    if (given.kind === "mcp") {
      const { kind, url, secret, client_id, client_secret, redirect } = given;
      const client = client_id ? { client_id, client_secret: client_secret || undefined } : undefined;
      const id = store.addConnection(c.var.user.id, {
        name,
        kind,
        data: { url, secret, client, oauth: {}, tools: [] },
      });
      try {
        return c.json({ id, signIn: (await openMcp(c.var.user.id, id, redirect)) ?? null });
      } catch (error) {
        store.removeConnection(c.var.user.id, id);
        throw error;
      }
    }
    let added: store.NewConnection;
    if (given.kind === "browser") added = { name, kind: "browser", data: { secret: randomUUID() } };
    else if (given.kind === "calendar") added = { name, kind: "calendar", data: { secret: given.link } };
    else {
      const { kind, ...mail } = given;
      added = {
        name,
        kind,
        data: { ...mail, user: mail.user || mail.address, folders: ["INBOX"] },
      };
    }
    await check(added);
    return c.json({ id: store.addConnection(c.var.user.id, added), signIn: null });
  })
  .patch("/connections/:id", body(change), async (c) => {
    const connection = store.getConnection(c.var.user.id, c.req.param("id"));
    const { name, rules, ...changes } = c.req.valid("json");
    checkName(c.var.user.id, name, connection.id);
    const changed = {
      ...connection,
      name,
      rules,
      data: { ...connection.data, ...changes },
    } as store.Connection;
    if (changes.secret) await check(changed);
    store.saveConnection(changed);
    if (changes.secret && changed.kind === "mcp")
      await loadTools(changed).catch((error) => {
        store.saveConnection(connection); // the token that worked
        throw error;
      });
    return c.json({});
  })
  .post("/connections/:id/sign-in", body(z.object({ redirect: z.url() })), async (c) => {
    const { redirect } = c.req.valid("json");
    return c.json({ signIn: (await startSignIn(c.var.user.id, c.req.param("id"), redirect)) ?? null });
  })
  /** Where a server sends the user back to after they agreed there. */
  .get("/connections/signed-in", async (c) => {
    const { state = "", code = "", iss, error_description, error } = c.req.query();
    try {
      if (!code) throw new Error(error_description ?? error ?? "The sign-in was not finished");
      return c.redirect(`/settings/connections?open=${await finishSignIn(c.var.user.id, state, code, iss)}`);
    } catch (error) {
      return c.redirect(`/settings/connections?problem=${encodeURIComponent((error as Error).message)}`);
    }
  })
  .get("/connections/:id/folders", async (c) => {
    const connection = store.getConnection(c.var.user.id, c.req.param("id"));
    if (connection.kind !== "mail") return c.json([]);
    return c.json(await withMail(connection.data, (account) => account.folders()));
  })
  /** The extension, ready for one connection. The page says at which address it reaches Cortex. */
  .get("/connections/:id/extension", (c) => {
    const connection = store.getConnection(c.var.user.id, c.req.param("id"));
    const cortex = c.req.query("cortex") ?? "";
    if (
      connection.kind !== "browser" ||
      !URL.canParse(cortex) ||
      new URL(cortex).host !== c.req.header("host")
    )
      return c.json({ error: "Download it from Settings, Connections" }, 400);
    return c.body(extensionZip(`${new URL(cortex).origin}/api/browser/${connection.data.secret}`), 200, {
      "content-type": "application/zip",
      "content-disposition": 'attachment; filename="cortex-extension.zip"',
    });
  })
  .delete("/connections/:id", (c) => {
    disconnect(store.getConnection(c.var.user.id, c.req.param("id")).id);
    store.removeConnection(c.var.user.id, c.req.param("id"));
    return c.json({});
  });
