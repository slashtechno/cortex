import { Hono } from "hono";
import { listMcpServers, upsertMcpServer, removeMcpServer } from "../mcp/registry.ts";
import { connectMcpServer, listMcpTools } from "../mcp/client.ts";
import { assertSafeMcpUrl, UnsafeMcpUrlError } from "../mcp/urlSafety.ts";
import { getVaultSecret } from "../vault/vault.ts";

export const mcpRoutes = new Hono();

mcpRoutes.get("/mcp/servers", async (c) => c.json({ servers: await listMcpServers() }));

// Add or edit — id doubles as the config key, same convention as
// routes/settings.ts's PUT /providers/:id.
mcpRoutes.put("/mcp/servers/:id", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json<{
    url?: string;
    description?: string;
    secrets?: string[];
    enabled?: boolean;
    defaultSafe?: boolean;
  }>();
  if (!body.url) return c.json({ error: "url required" }, 400);
  try {
    await assertSafeMcpUrl(body.url);
  } catch (err) {
    return c.json({ error: err instanceof UnsafeMcpUrlError ? err.message : "url must be a valid URL" }, 400);
  }
  await upsertMcpServer(id, {
    url: body.url,
    description: body.description,
    secrets: body.secrets ?? [],
    enabled: body.enabled ?? true,
    defaultSafe: body.defaultSafe ?? false,
  });
  return c.json({ servers: await listMcpServers() });
});

mcpRoutes.delete("/mcp/servers/:id", async (c) => {
  const removed = await removeMcpServer(c.req.param("id"));
  if (!removed) return c.json({ error: "not found in data/config.toml overrides" }, 404);
  return c.json({ servers: await listMcpServers() });
});

// Best-effort connectivity + tool-list check, for the "test connection"
// action on the MCP page — doesn't persist anything.
mcpRoutes.post("/mcp/servers/:id/test", async (c) => {
  const servers = await listMcpServers();
  const server = servers.find((s) => s.id === c.req.param("id"));
  if (!server) return c.notFound();
  try {
    await assertSafeMcpUrl(server.url);
    const headers: Record<string, string> = {};
    for (const name of server.secrets ?? []) {
      const value = await getVaultSecret(name);
      if (value) headers[/_TOKEN$|_KEY$|^AUTHORIZATION$/i.test(name) ? "Authorization" : `X-${name}`] = value;
    }
    const client = await connectMcpServer({ url: server.url, headers: Object.keys(headers).length ? headers : undefined });
    const tools = await listMcpTools(client);
    return c.json({ ok: true, toolCount: tools.length, tools: tools.map((t) => t.name) });
  } catch (err) {
    return c.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 502);
  }
});
