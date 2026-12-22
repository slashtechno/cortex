// Connections: add, a mail account's folders and which of them it may use, authorize (OAuth, with the callback the authorization server sends the browser to), refresh, per-tool policy, projects, remove.
import { Hono } from "hono";
import { siteOf } from "@cortex/shared";
import { z } from "zod";
import type { ApiDeps } from "./deps.ts";
import { body } from "./body.ts";
import { fail } from "./fail.ts";
import { NeedsClient } from "../connections/index.ts";

const Add = z.object({
  name: z.string().max(40),
  url: z.string().max(1000),
  auth: z.enum(["none", "token", "oauth"]),
  header: z.string().max(64).nullable().optional(),
  token: z.string().max(10_000).nullable().optional(),
  allowLocal: z.boolean().optional(),
  mailboxes: z.array(z.string().max(500)).max(500).optional(),
  addresses: z.array(z.string().max(320)).max(100).optional(),
});
const Edit = z.object({
  auth: z.enum(["none", "token", "oauth"]),
  header: z.string().max(64).nullable().optional(),
  token: z.string().max(10_000).nullable().optional(),
  clientId: z.string().max(500).nullable().optional(),
  clientSecret: z.string().max(2000).nullable().optional(),
});
const Probe = z.object({ url: z.string().max(1000), token: z.string().max(10_000), allowLocal: z.boolean().optional() });
const Mailboxes = z.object({ mailboxes: z.array(z.string().max(500)).max(500), addresses: z.array(z.string().max(320)).max(100) });
const Local = z.object({ on: z.boolean() });
const Policy = z.object({ policy: z.enum(["allow", "ask", "deny"]).nullable() });
const Projects = z.object({ projectIds: z.array(z.string()).max(1000) });
const Pair = z.object({ name: z.string().max(40) });
const Allow = z.object({ site: z.string().max(300) });
const Token = z.object({ token: z.string().min(1).max(10_000) });

export function connectionRoutes(o: ApiDeps) {
  const { connections } = o;
  const app = new Hono();
  const known = (id: string) => !!o.store.connection(id);

  app.get("/connections", (c) => c.json(connections.list()));
  app.post("/connections", async (c) => {
    const b = await body(c, Add);
    if (b instanceof Response) return b;
    try {
      return c.json(await connections.add(b), 201);
    } catch (e) {
      return fail(c, e);
    }
  });
  // Signs in to a mail account that is not saved yet and lists its folders; the answer is what the allowlist is chosen from.
  app.post("/connections/mailboxes", async (c) => {
    const b = await body(c, Probe);
    if (b instanceof Response) return b;
    try {
      return c.json({ mailboxes: await connections.mailboxes(b) });
    } catch (e) {
      return fail(c, e);
    }
  });
  app.get("/connections/:id/mailboxes", async (c) => {
    try {
      return c.json({ mailboxes: await connections.mailboxesOf(c.req.param("id")) });
    } catch (e) {
      return fail(c, e);
    }
  });
  app.put("/connections/:id/mailboxes", async (c) => {
    const b = await body(c, Mailboxes);
    if (b instanceof Response) return b;
    try {
      return c.json(await connections.setMailScope(c.req.param("id"), b.mailboxes, b.addresses));
    } catch (e) {
      return fail(c, e);
    }
  });
  app.patch("/connections/:id", async (c) => {
    const b = await body(c, Edit);
    if (b instanceof Response) return b;
    try {
      return c.json(await connections.edit(c.req.param("id"), b));
    } catch (e) {
      return fail(c, e);
    }
  });
  app.delete("/connections/:id", (c) => (connections.remove(c.req.param("id")) ? c.body(null, 204) : c.json({ error: "No such connection" }, 404)));
  app.post("/connections/:id/refresh", async (c) => (known(c.req.param("id")) ? c.json(await connections.refresh(c.req.param("id"))) : c.json({ error: "No such connection" }, 404)));
  app.put("/connections/:id/token", async (c) => {
    const b = await body(c, Token);
    if (b instanceof Response) return b;
    try {
      connections.setToken(c.req.param("id"), b.token);
      return c.json(await connections.refresh(c.req.param("id")));
    } catch (e) {
      return fail(c, e);
    }
  });
  app.patch("/connections/:id/tools/:tool", async (c) => {
    const b = await body(c, Policy);
    if (b instanceof Response) return b;
    try {
      connections.setPolicy(c.req.param("id"), c.req.param("tool"), b.policy);
      return c.json(connections.get(c.req.param("id")));
    } catch (e) {
      return fail(c, e);
    }
  });
  // Lets the connection reach its own host on a private or local address; the UI confirms with the host named.
  app.put("/connections/:id/local", async (c) => {
    const b = await body(c, Local);
    if (b instanceof Response) return b;
    if (!known(c.req.param("id"))) return c.json({ error: "No such connection" }, 404);
    return c.json(await connections.setAllowLocal(c.req.param("id"), b.on));
  });
  app.put("/connections/:id/projects", async (c) => {
    const b = await body(c, Projects);
    if (b instanceof Response) return b;
    try {
      connections.setProjects(c.req.param("id"), b.projectIds);
      return c.json(connections.get(c.req.param("id")));
    } catch (e) {
      return fail(c, e);
    }
  });

  // A code the extension reads from the page to pair this browser; the connection exists once it has.
  app.post("/connections/pair", async (c) => {
    const b = await body(c, Pair);
    if (b instanceof Response) return b;
    try {
      return c.json(o.link.startPairing(connections.freeName(b.name)));
    } catch (e) {
      return fail(c, e);
    }
  });
  // Allows a site ahead of a task asking for it, always.
  app.post("/connections/:id/grants", async (c) => {
    const b = await body(c, Allow);
    if (b instanceof Response) return b;
    const id = c.req.param("id");
    if (!connections.browserKey(id)) return c.json({ error: "No such browser" }, 404);
    const typed = b.site.trim();
    const site = siteOf(/^https?:\/\//i.test(typed) ? typed : `https://${typed}`);
    if (!site?.includes(".")) return c.json({ error: "Enter a site such as mail.example.com.", field: "site" }, 400);
    o.grants.give(id, site, "always", null);
    return c.json(connections.get(id), 201);
  });
  app.delete("/connections/:id/grants/:grant", (c) =>
    o.grants.remove(c.req.param("id"), c.req.param("grant")) ? c.json(connections.get(c.req.param("id"))) : c.json({ error: "This site was already removed." }, 404),
  );

  // The redirect goes back to the origin the browser used, so it works behind any proxy or tunnel.
  app.post("/connections/:id/authorize", async (c) => {
    const origin = c.req.header("origin") ?? new URL(c.req.url).origin;
    try {
      const start = await connections.authorize(c.req.param("id"), origin);
      // A device sign-in is read from the connection itself, which also reports when it stops.
      return c.json(start && "url" in start ? { url: start.url } : { connection: connections.get(c.req.param("id")) });
    } catch (e) {
      // `field` tells the form which input the answer is about.
      if (e instanceof NeedsClient) return c.json({ error: e.message, field: "clientId" }, 409);
      try {
        return fail(c, e);
      } catch {
        return c.json({ error: `Authorization failed: ${e instanceof Error ? e.message : e}` }, 502);
      }
    }
  });

  app.get("/connections/:id/oauth/callback", async (c) => {
    const id = c.req.param("id");
    const back = (q: string) => c.redirect(`/settings/connections?${q}`);
    const error = c.req.query("error");
    if (error) return back(`connection=${encodeURIComponent(id)}&error=${encodeURIComponent(c.req.query("error_description") ?? error)}`);
    try {
      await connections.finishAuthorize(id, c.req.query("code") ?? "", c.req.query("state"));
      return back(`connection=${encodeURIComponent(id)}&authorized=1`);
    } catch (e) {
      return back(`connection=${encodeURIComponent(id)}&error=${encodeURIComponent(e instanceof Error ? e.message : String(e))}`);
    }
  });

  return app;
}
