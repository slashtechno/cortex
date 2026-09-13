import { Hono } from "hono";
import { z } from "zod";
import { jsonBody } from "./validate.ts";
import {
  listMcpServers,
  upsertMcpServer,
  removeMcpServer,
  isBuiltinMcpServer,
  connectToMcpServer,
  setMcpToolOverride,
  setAllMcpToolOverrides,
  pruneOrphanedToolOverrides,
} from "../mcp/registry.ts";
import { finishMcpOAuth, listMcpTools } from "../mcp/client.ts";
import {
  CortexOAuthClientProvider,
  clearDeviceFlowPending,
  clearPendingOAuthFlow,
  disconnectMcpOAuth,
  getDeviceFlowPending,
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
      const client = await connectToMcpServer(server);
      const tools = await listMcpTools(client);
      return c.json({ ok: true, toolCount: tools.length, tools: tools.map((t) => t.name) });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 502);
    }
  })
  // Live per-tool list for the MCP page's enable/disable/trust UI — connects fresh (same as
  // "test" above) rather than reading whatever assembleTools() last cached, so the page always
  // reflects what the server declares RIGHT NOW. A successful connect is also the only safe
  // moment to prune stale tool overrides (see pruneOrphanedToolOverrides's own comment on why a
  // failed/empty connect must never be treated as "the tool was removed").
  .get("/mcp/servers/:id/tools", async (c) => {
    const id = c.req.param("id");
    const servers = await listMcpServers();
    const server = servers.find((s) => s.id === id);
    if (!server) return c.notFound();
    try {
      const client = await connectToMcpServer(server);
      const liveTools = await listMcpTools(client);
      await pruneOrphanedToolOverrides(id, liveTools.map((t) => t.name));
      const overrides = (await listMcpServers()).find((s) => s.id === id)?.tools ?? {};
      return c.json({
        ok: true,
        tools: liveTools.map((t) => ({
          name: t.name,
          description: t.description,
          enabled: overrides[t.name]?.enabled ?? true,
          // null (not "egress"/omitted) explicitly means "no override — falls back to this
          // server's defaultSafe" — the UI needs to tell "inherits the server default" apart
          // from "explicitly set to egress", since clearing an override is a real action (the
          // PATCH route below accepts trust: null to mean exactly that).
          trust: overrides[t.name]?.trust ?? null,
        })),
      });
    } catch (err) {
      return c.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, 502);
    }
  })
  // Sets or clears one tool's enable/trust override. trust: null clears any trust override
  // (falls back to the server's defaultSafe); omitting `enabled`/`trust` entirely leaves that
  // half of the override untouched — only what's actually present in the body is written.
  .patch(
    "/mcp/servers/:id/tools/:toolName",
    jsonBody(z.object({ enabled: z.boolean().optional(), trust: z.enum(["sandboxed", "egress"]).nullable().optional() })),
    async (c) => {
      const id = c.req.param("id");
      const toolName = c.req.param("toolName");
      const body = c.req.valid("json");
      const current = (await listMcpServers()).find((s) => s.id === id)?.tools?.[toolName];
      const nextEnabled = body.enabled !== undefined ? body.enabled : current?.enabled;
      const nextTrust = body.trust !== undefined ? (body.trust ?? undefined) : current?.trust;
      const updated = await setMcpToolOverride(
        id,
        toolName,
        nextEnabled === undefined && nextTrust === undefined ? null : { enabled: nextEnabled, trust: nextTrust }
      );
      if (!updated) return c.notFound();
      return c.json({ ok: true, override: updated.tools[toolName] ?? null });
    }
  )
  // Select all / deselect all — one read-modify-write for every named tool instead of one PATCH
  // per tool (the previous frontend approach: N concurrent PATCH requests, which is what actually
  // corrupted data/config.toml in production — many writers racing on the shared override-file
  // tmp path). See config/load.ts's serializeConfigWrite for why that's no longer able to corrupt
  // the file either way, but this route is still the correct, non-wasteful way to do it.
  .patch(
    "/mcp/servers/:id/tools",
    jsonBody(z.object({ toolNames: z.array(z.string()), enabled: z.boolean() })),
    async (c) => {
      const id = c.req.param("id");
      const body = c.req.valid("json");
      const updated = await setAllMcpToolOverrides(id, body.toolNames, body.enabled);
      if (!updated) return c.notFound();
      return c.json({ ok: true, tools: updated.tools });
    }
  )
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
