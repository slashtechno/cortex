import { Hono } from "hono";
import { z } from "zod";
import { jsonBody } from "./validate.ts";
import { listMcpServers, upsertMcpServer, removeMcpServer, resolveHeaders, isBuiltinMcpServer } from "../mcp/registry.ts";
import { connectMcpServer, finishMcpOAuth, listMcpTools } from "../mcp/client.ts";
import {
  CortexOAuthClientProvider,
  clearDeviceFlowPending,
  clearPendingOAuthFlow,
  disconnectMcpOAuth,
  getDeviceFlowPending,
  getStoredAccessToken,
  isMcpOAuthConnected,
  requirePublicOrigin,
  saveDeviceFlowPending,
  saveDeviceFlowTokens,
  verifyPendingState,
} from "../mcp/oauth.ts";
import { requestDeviceCode, pollForToken } from "../mcp/githubDeviceAuth.ts";
import { assertSafeMcpUrl, UnsafeMcpUrlError } from "../mcp/urlSafety.ts";
import { auth as driveOAuth } from "@modelcontextprotocol/sdk/client/auth.js";

const upsertServerSchema = z.object({
  url: z.string().optional(),
  description: z.string().optional(),
  secrets: z.array(z.string()).optional(),
  secretHeaders: z.record(z.string(), z.string()).optional(),
  authMode: z.enum(["headers", "oauth", "github-device"]).optional(),
  enabled: z.boolean().optional(),
  defaultSafe: z.boolean().optional(),
  prefixToolNames: z.boolean().optional(),
});

// Chained (not `x.get(...)` statements) — Hono's RPC client only infers
// types for routes registered in one continuous expression like this.
export const mcpRoutes = new Hono()
  .get("/mcp/servers", async (c) => c.json({ servers: await listMcpServers() }))
  // Add or edit — id doubles as the config key, same convention as
  // routes/settings.ts's PUT /providers/:id.
  .put("/mcp/servers/:id", jsonBody(upsertServerSchema), async (c) => {
    const id = c.req.param("id");
    const body = c.req.valid("json");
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
      prefixToolNames: body.prefixToolNames,
    });
    return c.json({ servers: await listMcpServers() });
  })
  .delete("/mcp/servers/:id", async (c) => {
    const id = c.req.param("id");
    const removed = await removeMcpServer(id);
    if (!removed) {
      const error = isBuiltinMcpServer(id) ? "built-in server — disable it instead of removing" : "not found";
      return c.json({ error }, 404);
    }
    return c.json({ servers: await listMcpServers() });
  })
  // Best-effort connectivity + tool-list check, for the "test connection"
  // action on the MCP page — doesn't persist anything.
  .post("/mcp/servers/:id/test", async (c) => {
    const servers = await listMcpServers();
    const server = servers.find((s) => s.id === c.req.param("id"));
    if (!server) return c.notFound();
    try {
      await assertSafeMcpUrl(server.url);
      let client;
      if (server.authMode === "oauth") {
        client = await connectMcpServer({ url: server.url, authProvider: new CortexOAuthClientProvider(server.id, false) });
      } else if (server.authMode === "github-device") {
        const token = await getStoredAccessToken(server.id);
        if (!token) return c.json({ ok: false, error: "not connected — connect it via device flow first" }, 502);
        client = await connectMcpServer({ url: server.url, headers: { Authorization: `Bearer ${token}` } });
      } else {
        const headers = await resolveHeaders(server.secrets ?? [], server.secretHeaders);
        client = await connectMcpServer({ url: server.url, headers: Object.keys(headers).length ? headers : undefined });
      }
      const tools = await listMcpTools(client);
      return c.json({ ok: true, toolCount: tools.length, tools: tools.map((t) => t.name) });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 502);
    }
  })
  // Reports whether this server currently has a saved OAuth token — doesn't
  // exercise the connection (that's the "test" button above); this is just a
  // vault-presence check for the UI's connected/not-connected badge.
  .get("/mcp/servers/:id/oauth/status", async (c) => {
    const servers = await listMcpServers();
    const server = servers.find((s) => s.id === c.req.param("id"));
    if (!server) return c.notFound();
    return c.json({ connected: await isMcpOAuthConnected(server.id) });
  })
  // Starts (or transparently refreshes) the OAuth authorization-code flow. Returns the
  // authorization URL for the BROWSER to navigate to directly — this can't be a fetch-and-follow
  // since the user has to interactively consent on the remote server, which then redirects back
  // to this app's own /mcp/oauth/callback/:id, a real top-level navigation.
  .post("/mcp/servers/:id/oauth/start", async (c) => {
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
  })
  // The remote authorization server redirects the user's browser here after they approve or
  // deny. requireAuth keeps a logged-out browser out, but the `state` check below is the
  // actual CSRF defense — it stops a *logged-in* user's browser completing a flow it didn't
  // start (e.g. a crafted callback link with someone else's authorization code).
  .get("/mcp/oauth/callback/:id", async (c) => {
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
      // Absolute, not relative — the page to land on is the SPA `web` serves, which shares one
      // public origin behind Caddy in prod but runs on a different port in dev.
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
  })
  .post("/mcp/servers/:id/oauth/disconnect", async (c) => {
    await disconnectMcpOAuth(c.req.param("id"));
    return c.json({ ok: true });
  })
  // GitHub device flow (githubDeviceAuth.ts) — a poll-based alternative to the redirect-based
  // routes above. device_code is kept server-side (in the same vault blob as pendingState/
  // pendingCodeVerifier) rather than round-tripped through the browser.
  .post("/mcp/servers/:id/oauth/device/start", async (c) => {
    try {
      const result = await requestDeviceCode();
      await saveDeviceFlowPending(c.req.param("id"), {
        deviceCode: result.deviceCode,
        interval: result.intervalSeconds,
        expiresInSeconds: result.expiresInSeconds,
      });
      return c.json({
        userCode: result.userCode,
        verificationUri: result.verificationUri,
        verificationUriComplete: result.verificationUriComplete,
        intervalSeconds: result.intervalSeconds,
        expiresInSeconds: result.expiresInSeconds,
      });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : String(err) }, 502);
    }
  })
  // Called once per poll interval by the frontend — a single poll attempt against GitHub, not
  // a loop, so a dropped connection here just means the next poll picks up where it left off.
  .post("/mcp/servers/:id/oauth/device/poll", async (c) => {
    const id = c.req.param("id");
    const pending = await getDeviceFlowPending(id);
    if (!pending) return c.json({ status: "error", error: "no pending device flow — restart the connection" }, 400);
    try {
      const result = await pollForToken(pending.deviceCode);
      if (result.status === "connected") {
        await saveDeviceFlowTokens(id, result.tokens);
        return c.json({ status: "connected" });
      }
      if (result.status === "error") {
        await clearDeviceFlowPending(id);
        return c.json({ status: "error", error: result.error });
      }
      return c.json({ status: "pending", intervalSeconds: result.intervalSeconds });
    } catch (err) {
      return c.json({ status: "error", error: err instanceof Error ? err.message : String(err) }, 502);
    }
  });
