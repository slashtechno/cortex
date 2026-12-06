// Connections against an in-process MCP server: discovery, naming, per-tool policy, project scoping, and writes asking in Auto.
import { expect, test } from "bun:test";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { mcp } from "../src/adapters/mcp/index.ts";
import type { ConnectionTarget } from "../src/ports/connections.ts";
import { rig, settled, signIn, waiting } from "./helpers.ts";

function fakeServer() {
  const calls: { tool: string; args: unknown }[] = [];
  const targets: ConnectionTarget[] = [];
  const make = () => {
    const s = new McpServer({ name: "notes", version: "1.0.0" });
    s.registerTool(
      "search",
      { description: "Find pages", inputSchema: { q: z.string() }, annotations: { readOnlyHint: true } },
      async (a) => (calls.push({ tool: "search", args: a }), { content: [{ type: "text", text: `found ${a.q}` }] }),
    );
    s.registerTool(
      "update_page",
      { description: "Change a page", inputSchema: { id: z.string(), text: z.string() } },
      async (a) => (calls.push({ tool: "update_page", args: a }), { content: [{ type: "text", text: "updated" }] }),
    );
    s.registerTool(
      "tidy",
      { description: "Sort a page's list", inputSchema: { id: z.string() }, annotations: { destructiveHint: false, openWorldHint: false } },
      async (a) => (calls.push({ tool: "tidy", args: a }), { content: [{ type: "text", text: "tidied" }] }),
    );
    s.registerTool("page.export", { description: "Export", inputSchema: {}, annotations: { readOnlyHint: true } }, async () => ({ content: [{ type: "text", text: "x" }] }));
    return s;
  };
  const port = mcp({
    guard: async () => {},
    transport: (t) => {
      targets.push(t);
      const [client, server] = InMemoryTransport.createLinkedPair();
      void make().connect(server);
      return client;
    },
  });
  return { port, calls, targets };
}

test("a connection lists its tools as mcp__<service>__<tool> with what Auto does with each, and sends its token", async () => {
  const f = fakeServer();
  const r = rig([], { connections: f.port });
  const c = await r.connections.add({ name: "Notes", url: "https://notes.example/mcp", auth: "token", token: "tok-1" });
  expect(c).toMatchObject({ name: "notes", status: "ready", hasCredentials: true });
  expect(c.tools.map((t) => [t.toolName, t.gate])).toEqual([
    ["mcp__notes__page_export", "run"],
    ["mcp__notes__search", "run"],
    ["mcp__notes__tidy", "review"],
    ["mcp__notes__update_page", "ask"],
  ]);
  expect(f.targets[0]).toEqual({ url: "https://notes.example/mcp", headers: { Authorization: "Bearer tok-1" } });
  expect(JSON.stringify(r.connections.list())).not.toContain("tok-1");
  await expect(r.connections.add({ name: "notes", url: "https://x.example", auth: "none" })).rejects.toThrow("exists");
  await expect(r.connections.add({ name: "bad name", url: "https://x.example", auth: "none" })).rejects.toThrow("lowercase");
  r.close();
});

test("in Auto a read runs, a write that may send or delete asks without review, and a denied tool is not offered", async () => {
  const f = fakeServer();
  const r = rig(
    [
      { text: "", calls: [{ tool: "mcp__notes__search", args: { q: "plan" } }] },
      { text: "", calls: [{ tool: "mcp__notes__update_page", args: { id: "p1", text: "new" } }] },
      { text: "", calls: [{ tool: "mcp__notes__tidy", args: { id: "p1" } }] },
      { text: "done" },
    ],
    { connections: f.port },
  );
  const c = await r.connections.add({ name: "notes", url: "https://notes.example/mcp", auth: "none" });
  r.connections.setPolicy(c.id, "page.export", "deny");
  const t = r.store.createTask({ model: "fake", mode: "auto" });
  r.send(t.id, "go");
  let v = await waiting(r.store, t.id);
  expect(r.model.requests[0]!.tools.map((x) => x.name).filter((n) => n.startsWith("mcp__"))).toEqual(["mcp__notes__search", "mcp__notes__tidy", "mcp__notes__update_page"]);
  expect(r.model.requests[0]!.tools.find((x) => x.name === "mcp__notes__search")!.parameters).toMatchObject({ type: "object", properties: { q: { type: "string" } } });
  const tools = v.items.filter((i) => i.kind === "tool");
  expect(tools[0]).toMatchObject({ state: "ok", output: "found plan", gate: { verdict: "run", by: "connection" } });
  expect(tools[1]).toMatchObject({ state: "waiting", gate: { verdict: "ask", by: "connection" } });
  expect(r.reviewer.calls).toHaveLength(0);
  expect(f.calls.map((x) => x.tool)).toEqual(["search"]);

  r.runner.decide(r.store.pendingActions(t.id)[0]!.id, "approve");
  v = await settled(r.store, t.id);
  expect(f.calls.map((x) => x.tool)).toEqual(["search", "update_page", "tidy"]);
  // A declared-safe write goes to the reviewer.
  expect(r.reviewer.calls).toEqual([expect.objectContaining({ tool: "mcp__notes__tidy", kind: "connection", args: { id: "p1" } })]);
  expect(v.items.at(-1)).toMatchObject({ kind: "assistant", text: "done" });
  r.close();
});

test("a project offers only the connections chosen for it, and new projects start with Home's", async () => {
  const f = fakeServer();
  const r = rig([{ text: "a" }, { text: "b" }, { text: "c" }], { connections: f.port });
  const home = r.store.projects()[0]!;
  const work = r.store.createProject({ slug: "work", name: "Work" });
  const c = await r.connections.add({ name: "notes", url: "https://notes.example/mcp", auth: "none" });
  expect(r.connections.get(c.id).projectIds.sort()).toEqual([home.id, work.id].sort());
  r.connections.setProjects(c.id, [work.id]);
  const later = r.store.createProject({ slug: "later", name: "Later" });

  const offered = async (projectId: string) => {
    const t = r.store.createTask({ model: "fake", projectId });
    r.send(t.id, "hi");
    await settled(r.store, t.id);
    return r.model.requests.at(-1)!.tools.some((x) => x.name.startsWith("mcp__notes__"));
  };
  expect(await offered(home.id)).toBe(false);
  expect(await offered(work.id)).toBe(true);
  expect(await offered(later.id)).toBe(false);
  r.close();
});

test("an OAuth callback must carry the state of a flow this connection started", async () => {
  const f = fakeServer();
  const r = rig([], { connections: f.port });
  const c = await r.connections.add({ name: "cal", url: "https://cal.example/mcp", auth: "oauth" });
  expect(c.status).toBe("needs_auth");
  await expect(r.connections.finishAuthorize(c.id, "code", "forged")).rejects.toThrow("not started here");
  const call = await signIn(r);
  const res = await call("GET", `/connections/${c.id}/oauth/callback?code=x&state=y`);
  expect(res.status).toBe(302);
  expect(res.headers.get("location")).toContain("error=");
  r.close();
});

test("a connection's sign-in changes in place: tool settings stay, and credentials of the old kind go", async () => {
  const f = fakeServer();
  const r = rig([], { connections: f.port });
  const call = await signIn(r);
  const c = await r.connections.add({ name: "Notes", url: "https://notes.example/mcp", auth: "none" });
  r.connections.setPolicy(c.id, "update_page", "deny");

  const token = await (await call("PATCH", `/connections/${c.id}`, { auth: "token", header: "X-Api-Key", token: "tok-9" })).json();
  expect(token).toMatchObject({ auth: "token", header: "X-Api-Key", hasCredentials: true, status: "ready" });
  expect(token.tools.find((t: { name: string }) => t.name === "update_page").policy).toBe("deny");
  expect(f.targets.at(-1)?.headers).toEqual({ "X-Api-Key": "tok-9" });

  // The header alone changes; the saved token is kept.
  await call("PATCH", `/connections/${c.id}`, { auth: "token", header: "Authorization" });
  expect(f.targets.at(-1)?.headers).toEqual({ Authorization: "Bearer tok-9" });
  expect((await call("PATCH", `/connections/${c.id}`, { auth: "token", header: "bad header" })).status).toBe(400);

  const oauth = await (await call("PATCH", `/connections/${c.id}`, { auth: "oauth" })).json();
  expect(oauth).toMatchObject({ auth: "oauth", header: null, hasCredentials: false, status: "needs_auth" });
  expect(oauth.tools.find((t: { name: string }) => t.name === "update_page").policy).toBe("deny");
  expect((await call("PATCH", `/connections/${c.id}`, { auth: "token" })).status).toBe(400);

  const none = await (await call("PATCH", `/connections/${c.id}`, { auth: "none" })).json();
  expect(none).toMatchObject({ auth: "none", hasCredentials: false, status: "ready" });
  expect(f.targets.at(-1)?.headers).toBeUndefined();
  r.close();
});

test("removing a connection with tools succeeds; the cascade's rows are not mistaken for a missing one", async () => {
  const r = rig([], { connections: fakeServer().port });
  const c = await r.connections.add({ name: "Notes", url: "https://notes.example/mcp", auth: "none" });
  expect(c.tools.length).toBeGreaterThan(0);
  const call = await signIn(r);
  expect((await call("DELETE", `/connections/${c.id}`)).status).toBe(204);
  expect((await call("DELETE", `/connections/${c.id}`)).status).toBe(404);
  r.close();
});
