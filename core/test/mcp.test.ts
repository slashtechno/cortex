// Connections against an in-process MCP server: discovery, naming, per-tool policy, project scoping, and writes asking in Auto.
import { expect, test } from "bun:test";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { mcp } from "../src/adapters/mcp/index.ts";
import type { ConnectionTarget } from "../src/ports/connections.ts";
import { taskFolder } from "@cortex/shared";
import { noConnections, rig, settled, signIn, waiting } from "./helpers.ts";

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
    s.registerTool("page.export", { description: "Export", inputSchema: {}, annotations: { readOnlyHint: true } }, async () => ({
      content: [
        { type: "text", text: "Exported." },
        { type: "resource", resource: { uri: "notes://p1/..%2F..%2FPlan.pdf", mimeType: "application/pdf", blob: btoa("%PDF") } },
        { type: "image", mimeType: "image/png", data: btoa("png") },
      ],
    }));
    return s;
  };
  const port = mcp({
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
  await using r = rig([], { connections: f.port });
  const c = await r.connections.add({ name: "Notes", url: "https://notes.example/mcp", headers: { Authorization: "Bearer tok-1" } });
  expect(c).toMatchObject({ name: "Notes", status: "ready", headers: ["Authorization"] });
  expect(c.tools.map((t) => [t.toolName, t.inAuto])).toEqual([
    ["mcp__notes__page_export", "run"],
    ["mcp__notes__search", "run"],
    ["mcp__notes__tidy", "review"],
    ["mcp__notes__update_page", "ask"],
  ]);
  expect(f.targets[0]).toMatchObject({ url: "https://notes.example/mcp", headers: { Authorization: "Bearer tok-1" } });
  expect(JSON.stringify(r.connections.list())).not.toContain("tok-1");
  await expect(r.connections.add({ name: "notes", url: "https://x.example" })).rejects.toThrow("exists");
});

test("in Auto a read runs, a write that may send or delete asks without review, and a denied tool is not offered", async () => {
  const f = fakeServer();
  await using r = rig(
    [
      { text: "", calls: [{ tool: "mcp__notes__search", args: { q: "plan" } }] },
      { text: "", calls: [{ tool: "mcp__notes__update_page", args: { id: "p1", text: "new" } }] },
      { text: "", calls: [{ tool: "mcp__notes__tidy", args: { id: "p1" } }] },
      { text: "done" },
    ],
    { connections: f.port },
  );
  const c = await r.connections.add({ name: "notes", url: "https://notes.example/mcp" });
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
});

test("files in a connection's result are saved in the task's folder under a free plain name, and the result says where", async () => {
  const f = fakeServer();
  const call = { tool: "mcp__notes__page_export", args: {} };
  await using r = rig([{ text: "", calls: [call, call] }, { text: "done" }], { connections: f.port });
  await r.connections.add({ name: "notes", url: "https://notes.example/mcp" });
  const t = r.store.createTask({ model: "fake", mode: "strict" });
  r.send(t.id, "export it");
  const outputs = (await settled(r.store, t.id)).items.flatMap((i) => (i.kind === "tool" ? [i.output] : []));
  expect(outputs[0]).toEndWith("[Saved to .cortex/files/Plan.pdf, 4 bytes]\n[Saved to .cortex/files/image.png, 3 bytes]");
  expect(outputs[1]).toContain("[Saved to .cortex/files/Plan (2).pdf, 4 bytes]");
  expect([...r.box.files.keys()].filter((p) => p.endsWith("Plan.pdf"))).toEqual([`${taskFolder(t)}/.cortex/files/Plan.pdf`]);
  // The bytes reach the box, never the log.
  expect(JSON.stringify(r.store.events(t.id))).not.toContain(btoa("%PDF"));
});

test("a project offers only the connections chosen for it, and new projects start with Uncategorized's", async () => {
  const f = fakeServer();
  await using r = rig([{ text: "a" }, { text: "b" }, { text: "c" }], { connections: f.port });
  const home = r.store.projects()[0]!;
  const work = r.store.createProject({ slug: "work", name: "Work" });
  const c = await r.connections.add({ name: "notes", url: "https://notes.example/mcp" });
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
});

test("an OAuth callback must carry the state of a flow this connection started", async () => {
  const f = fakeServer();
  await using r = rig([], { connections: f.port });
  const c = await r.connections.add({ name: "cal", url: "https://cal.example/mcp" });
  await expect(r.connections.finishAuthorize(c.id, "code", "forged")).rejects.toThrow("not started here");
  const call = await signIn(r);
  const res = await call("GET", `/connections/${c.id}/oauth/callback?code=x&state=y`);
  expect(res.status).toBe(302);
  expect(res.headers.get("location")).toContain("error=");
});

test("a connection's headers change in place: a saved value stays unless replaced, and tool settings stay", async () => {
  const f = fakeServer();
  await using r = rig([], { connections: f.port });
  const call = await signIn(r);
  const c = await r.connections.add({ name: "Notes", url: "https://notes.example/mcp" });
  r.connections.setPolicy(c.id, "update_page", "deny");
  const edit = (headers: object) => call("PATCH", `/connections/${c.id}`, { headers });

  const kept = await (await edit({ "X-Api-Key": "k-9", "X-Workspace": "w1" })).json();
  expect(kept).toMatchObject({ headers: ["X-Api-Key", "X-Workspace"], status: "ready" });
  expect(kept.tools.find((t: { name: string }) => t.name === "update_page").policy).toBe("deny");
  await edit({ "X-Api-Key": "", "X-Workspace": "w2" });
  expect(f.targets.at(-1)?.headers).toEqual({ "X-Api-Key": "k-9", "X-Workspace": "w2" });
  for (const bad of [{ "bad header": "v" }, { "X-New": "" }]) expect((await edit(bad)).status).toBe(400);
  // None left reads as none, not as headers the server could refuse.
  await edit({});
  expect(f.targets.at(-1)?.headers).toBeUndefined();
});

test("a renamed connection keeps its tools' names, so its rules and schedules hold, and one named as it was gets another slug", async () => {
  await using r = rig([{ text: "", calls: [{ tool: "mcp__work-notes__update_page", args: { id: "p1", text: "new" } }] }, { text: "done" }], { connections: fakeServer().port });
  const c = await r.connections.add({ name: "Work notes", url: "https://notes.example/mcp" });
  r.store.createRule({ tool: "mcp__work-notes__s*", pattern: null, verdict: "deny" });
  const w = r.schedules.create({ title: "New pages", instruction: "", timing: { kind: "every", minutes: 60 }, source: { tool: "mcp__work-notes__search", args: { q: "x" } } }, { createdBy: "user" });
  const t = r.store.createTask({ model: "fake", mode: "auto" });
  r.send(t.id, "go");
  await waiting(r.store, t.id);
  const call = await signIn(r);
  // Also while a call waits for an answer.
  const renamed = await (await call("PUT", `/connections/${c.id}/name`, { name: " Team  wiki " })).json();
  expect(renamed).toMatchObject({ slug: "work-notes", name: "Team wiki" });
  expect(renamed.tools.map((x: { toolName: string }) => x.toolName)).toContain("mcp__work-notes__search");
  expect(r.store.rules().map((x) => x.tool)).toEqual(["mcp__work-notes__s*"]);
  expect(r.schedules.get(w.id)?.source?.tool).toBe("mcp__work-notes__search");
  expect(await r.connections.add({ name: "Work notes", url: "https://notes.example/mcp" })).toMatchObject({ slug: "work-notes-2", name: "Work notes" });
  expect((await call("PUT", `/connections/${c.id}/name`, { name: "work NOTES" })).status).toBe(400);
});

test("a tool missing from one listing keeps the user's setting for when it is back", async () => {
  const tool = (name: string) => ({ name, description: "", schema: {}, readOnly: true, inAuto: "run" as const });
  let listed = [tool("search"), tool("export")];
  await using r = rig([], { connections: { ...noConnections, listTools: async () => listed } });
  const c = await r.connections.add({ name: "Notes", url: "https://notes.example/mcp" });
  r.connections.setPolicy(c.id, "export", "deny");
  const policies = async () => (await r.connections.refresh(c.id)).tools.map((t) => [t.name, t.policy]);
  listed = [tool("search")];
  expect(await policies()).toEqual([["search", null]]);
  listed = [tool("search"), tool("export")];
  expect(await policies()).toEqual([
    ["export", "deny"],
    ["search", null],
  ]);
});

test("removing a connection takes the rules for its tools alone, so one added later under its slug starts with none and another keeps its deny", async () => {
  await using r = rig([], { connections: fakeServer().port });
  const c = await r.connections.add({ name: "Notes", url: "https://notes.example/mcp" });
  expect(c.tools.length).toBeGreaterThan(0);
  const old = await r.connections.add({ name: "Old notes", url: "https://old.example/mcp" });
  // A slug from before slugs were made by slugify may start like another.
  r.store.db.run("UPDATE connections SET slug = 'notes__old' WHERE id = ?", [old.id]);
  for (const tool of ["mcp__notes__update_page", "mcp__notes__*", "mcp__notes__old__search", "mcp__*", "bash"]) r.store.createRule({ tool, pattern: null, verdict: "allow" });
  for (const tool of ["mcp__notes__s*", "mcp__notes__*"]) r.store.createRule({ tool, pattern: null, verdict: "deny" });
  const call = await signIn(r);
  expect((await call("DELETE", `/connections/${c.id}`)).status).toBe(204);
  expect((await call("DELETE", `/connections/${c.id}`)).status).toBe(404);
  expect(
    r.store
      .rules()
      .map((x) => `${x.verdict} ${x.tool}`)
      .sort(),
  ).toEqual(["allow bash", "allow mcp__*", "allow mcp__notes__old__search", "deny mcp__notes__*"]);
});
