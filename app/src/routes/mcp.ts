import { Hono } from "hono";
import { listMcpServers, upsertMcpServer, removeMcpServer, resolveHeaders } from "../mcp/registry.ts";
import { connectMcpServer, finishMcpOAuth, listMcpTools } from "../mcp/client.ts";
import {
  CortexOAuthClientProvider,
  clearPendingOAuthFlow,
  disconnectMcpOAuth,
  isMcpOAuthConnected,
  requirePublicOrigin,
  verifyPendingState,
} from "../mcp/oauth.ts";
import { assertSafeMcpUrl, UnsafeMcpUrlError } from "../mcp/urlSafety.ts";
import { auth as driveOAuth } from "@modelcontextprotocol/sdk/client/auth.js";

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
    secretHeaders?: Record<string, string>;
    authMode?: "headers" | "oauth";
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
    secretHeaders: body.secretHeaders ?? {},
    authMode: body.authMode,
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
    let client;
    if (server.authMode === "oauth") {
      client = await connectMcpServer({ url: server.url, authProvider: new CortexOAuthClientProvider(server.id, false) });
    } else {
      const headers = await resolveHeaders(server.secrets ?? [], server.secretHeaders);
      client = await connectMcpServer({ url: server.url, headers: Object.keys(headers).length ? headers : undefined });
    }
    const tools = await listMcpTools(client);
    return c.json({ ok: true, toolCount: tools.length, tools: tools.map((t) => t.name) });
  } catch (err) {
    return c.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 502);
  }
});

// Reports whether this server currently has a saved OAuth token — doesn't
// exercise the connection (that's the "test" button above); this is just a
// vault-presence check for the UI's connected/not-connected badge.
mcpRoutes.get("/mcp/servers/:id/oauth/status", async (c) => {
  const servers = await listMcpServers();
  const server = servers.find((s) => s.id === c.req.param("id"));
  if (!server) return c.notFound();
  return c.json({ connected: await isMcpOAuthConnected(server.id) });
});

// Starts (or, for an already-connected server whose access token merely
// expired, transparently refreshes) the OAuth authorization-code flow.
// Returns the authorization URL for the BROWSER to navigate to directly —
// this can't be a fetch-and-follow, since the user has to interactively
// consent on the remote server; the frontend does `window.location.href =
// authorizationUrl`. That server then redirects back to this app's own
// /mcp/oauth/callback/:id (below), a real top-level navigation, which is
// why the redirect_uri has to be an app-owned route in the first place —
// only `app` can reach Vault to save the resulting tokens (see
// ARCHITECTURE.md's trust boundary), and Caddy already proxies /api/*
// straight through with nothing route-specific to add there.
mcpRoutes.post("/mcp/servers/:id/oauth/start", async (c) => {
  const id = c.req.param("id");
  const servers = await listMcpServers();
  const server = servers.find((s) => s.id === id);
  if (!server) return c.notFound();
  try {
    await assertSafeMcpUrl(server.url);
  } catch (err) {
    return c.json({ error: err instanceof UnsafeMcpUrlError ? err.message : "url must be a valid URL" }, 400);
  }
  try {
    requirePublicOrigin();
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
  const provider = new CortexOAuthClientProvider(id, /* interactive */ true);
  try {
    const result = await driveOAuth(provider, { serverUrl: server.url });
    if (result === "AUTHORIZED") return c.json({ connected: true });
    if (provider.lastAuthorizationUrl) return c.json({ authorizationUrl: provider.lastAuthorizationUrl });
    return c.json({ error: "authorization server did not return an authorization URL" }, 502);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 502);
  }
});

// The remote authorization server redirects the user's browser here after
// they approve or deny. This is a same-site top-level GET navigation, so
// the session cookie still comes along (SameSite=Lax) — index.ts's default
// requireAuth is enough to keep a logged-out browser out, but the `state`
// check below is the actual CSRF defense: it's what stops a *logged-in*
// user's browser from completing a flow it didn't start (e.g. a crafted
// callback link with someone else's authorization code).
mcpRoutes.get("/mcp/oauth/callback/:id", async (c) => {
  const id = c.req.param("id");
  const code = c.req.query("code");
  const state = c.req.query("state");
  const oauthError = c.req.query("error");
  const origin = (() => {
    try {
      return requirePublicOrigin();
    } catch {
      return null;
    }
  })();
  const back = (status: "connected" | "error", message?: string) => {
    const qs = new URLSearchParams({ oauth: status, server: id });
    if (message) qs.set("message", message);
    // Absolute, not relative — this route is served by `app`, but the page
    // the user should land on is the SPA `web` serves; both share one
    // public origin behind Caddy (see web/Caddyfile), so a relative
    // redirect would only resolve correctly by accident in prod and never
    // in dev (app and web run on different ports there).
    return c.redirect(`${origin ?? ""}/mcp?${qs.toString()}`);
  };

  if (!origin) return back("error", "CORTEX_PUBLIC_URL is not set");
  if (oauthError) return back("error", oauthError);
  if (!code) return back("error", "missing authorization code");

  const servers = await listMcpServers();
  const server = servers.find((s) => s.id === id);
  if (!server) return back("error", "unknown server");

  if (!(await verifyPendingState(id, state))) {
    return back("error", "state mismatch — restart the connection");
  }

  try {
    const provider = new CortexOAuthClientProvider(id, true);
    await finishMcpOAuth(server.url, provider, code);
    await clearPendingOAuthFlow(id);
    return back("connected");
  } catch (err) {
    return back("error", err instanceof Error ? err.message : String(err));
  }
});

mcpRoutes.post("/mcp/servers/:id/oauth/disconnect", async (c) => {
  await disconnectMcpOAuth(c.req.param("id"));
  return c.json({ ok: true });
});
