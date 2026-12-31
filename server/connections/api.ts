import { Hono } from "hono";
import { z } from "zod";
import { type SignedIn, signedIn } from "../auth/guard.ts";
import { body } from "../http.ts";
import { loadCalendar } from "./calendar.ts";
import { withMail } from "./mail/account.ts";
import * as store from "./store.ts";
import { prefixOf, toolsOf } from "./tools.ts";

const name = z.string().trim().min(1, "Give it a name").max(40);
const secret = z.string().trim().min(1, "Enter the password");
const host = z
  .string()
  .trim()
  .regex(/^[\w.-]+(:\d+)?$/, "Enter a server such as imap.example.com");

const newConnection = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("calendar"), name, link: z.url("Paste the whole link") }),
  z.object({
    kind: z.literal("mail"),
    ...{ name, secret, imap: host, smtp: host },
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
  recipients: z
    .array(
      z
        .string()
        .trim()
        .toLowerCase()
        .regex(/^[^\s@]*@[^\s@]+$/, "Use addresses such as robin@example.com, or @example.com"),
    )
    .optional(),
  rules: z.record(z.string(), z.enum(["off", "ask", "allow"])),
});

/** What the page shows. The password or link stays here. */
function shown(connection: store.Connection) {
  const { id, name, kind, rules, data } = connection;
  const tools = toolsOf(connection).map(({ name, description, asks, allowed }) => ({
    ...{ name, description, reads: !asks },
    rule: rules[name] ?? (!asks || allowed ? ("allow" as const) : ("ask" as const)),
  }));
  const mail =
    kind === "mail"
      ? { address: data.address, sender: data.sender, folders: data.folders, recipients: data.recipients }
      : null;
  return { id, name, kind, tools, mail };
}

const check = ({ kind, data }: store.NewConnection) =>
  kind === "mail" ? withMail(data, async () => {}) : loadCalendar(data.secret);

function checkName(userId: string, name: string, id?: string) {
  if (!prefixOf(name)) throw new Error("Use a name with letters or digits");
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
    let added: store.NewConnection;
    if (given.kind === "calendar") added = { name, kind: "calendar", data: { secret: given.link } };
    else {
      const { kind, ...mail } = given;
      added = {
        name,
        kind,
        data: { ...mail, user: mail.user || mail.address, folders: ["INBOX"], recipients: [] },
      };
    }
    await check(added);
    return c.json({ id: store.addConnection(c.var.user.id, added) });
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
    return c.json({});
  })
  .get("/connections/:id/folders", async (c) => {
    const connection = store.getConnection(c.var.user.id, c.req.param("id"));
    if (connection.kind !== "mail") return c.json([]);
    return c.json(await withMail(connection.data, (account) => account.folders()));
  })
  .delete("/connections/:id", (c) => {
    store.removeConnection(c.var.user.id, c.req.param("id"));
    return c.json({});
  });
