import { Hono } from "hono";
import { z } from "zod";
import { jsonBody, errorMessage } from "./validate.ts";
import {
  listMcpServers,
  upsertMcpServer,
  removeMcpServer,
  isBuiltinMcpServer,
  withMcpClient,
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

const urlError = (err: unknown) => (err instanceof UnsafeMcpUrlError ? err.message : "url must be a valid URL");

export const mcpRoutes = new Hono()
  .get("/mcp/servers", async (c) => c.json({ servers: await listMcpServers() }))
  // Creates or edits a server; the id is its config key.
  .put("/mcp/servers/:id", jsonBody(upsertServerSchema), async (c) => {
    const id = c.req.param("id");
    const body = c.req.valid("json");
    if (!body.url) return c.json({ error: "url required" }, 400);
    try {
      await assertSafeMcpUrl(body.url);
    } catch (err) {
      return c.json({ error: urlError(err) }, 400);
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
  // Connectivity and tool-list check for the "test connection" action; persists nothing.
  .post("/mcp/servers/:id/test", async (c) => {
    const servers = await listMcpServers();
    const server = servers.find((s) => s.id === c.req.param("id"));
    if (!server) return c.notFound();
    try {
      const tools = await withMcpClient(server, listMcpTools);
      return c.json({ ok: true, toolCount: tools.length, tools: tools.map((t) => t.name) });
    } catch (err) {
      return c.json({ ok: false, error: errorMessage(err) }, 502);
    }
  })
  // Live tool list for the enable/disable/trust UI, fetched fresh from the server. A successful
  // connect is the only safe moment to prune stale overrides: a failed connect must never read
  // as "the tool was removed".
  .get("/mcp/servers/:id/tools", async (c) => {
    const id = c.req.param("id");
    const servers = await listMcpServers();
    const server = servers.find((s) => s.id === id);
    if (!server) return c.notFound();
    try {
      const liveTools = await withMcpClient(server, listMcpTools);
      await pruneOrphanedToolOverrides(id, liveTools.map((t) => t.name));
      const overrides = (await listMcpServers()).find((s) => s.id === id)?.tools ?? {};
      return c.json({
        ok: true,
        tools: liveTools.map((t) => ({
          name: t.name,
          description: t.description,
          enabled: overrides[t.name]?.enabled ?? true,
          // null means no override (inherits the server's defaultSafe), distinct from an explicit "egress".
          trust: overrides[t.name]?.trust ?? null,
        })),
      });
    } catch (err) {
      return c.json({ ok: false, error: errorMessage(err) }, 502);
    }
  })
  // Sets or clears one tool's override. trust: null clears the trust override; an omitted field is left as is.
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
  // Select all / deselect all in one config write instead of one PATCH per tool.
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
  // Whether a saved OAuth token exists in the vault; does not exercise the connection.
  .get("/mcp/servers/:id/oauth/status", async (c) => {
    const servers = await listMcpServers();
    const server = servers.find((s) => s.id === c.req.param("id"));
    if (!server) return c.notFound();
    return c.json({ connected: await isMcpOAuthConnected(server.id) });
  })
  // Starts (or refreshes) the OAuth authorization-code flow and returns the URL for the browser
  // to navigate to; the user consents there and is redirected back to /mcp/oauth/callback/:id.
  .post("/mcp/servers/:id/oauth/start", async (c) => {
    const id = c.req.param("id");
    const servers = await listMcpServers();
    const server = servers.find((s) => s.id === id);
    if (!server) return c.notFound();
    try {
      await assertSafeMcpUrl(server.url);
    } catch (err) {
      return c.json({ error: urlError(err) }, 400);
    }
    try {
      requirePublicOrigin();
    } catch (err) {
      return c.json({ error: errorMessage(err) }, 400);
    }
    const provider = new CortexOAuthClientProvider(id, /* interactive */ true);
    try {
      const result = await driveOAuth(provider, { serverUrl: server.url });
      if (result === "AUTHORIZED") return c.json({ connected: true });
      if (provider.lastAuthorizationUrl) return c.json({ authorizationUrl: provider.lastAuthorizationUrl });
      return c.json({ error: "authorization server did not return an authorization URL" }, 502);
    } catch (err) {
      return c.json({ error: errorMessage(err) }, 502);
    }
  })
  // The authorization server redirects the browser here after approve or deny. The `state` check
  // is the CSRF defense: it stops a logged-in browser from completing a flow it did not start.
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
      // Absolute: the SPA is on the public origin in production and a different port in dev.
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
      return back("error", errorMessage(err));
    }
  })
  .post("/mcp/servers/:id/oauth/disconnect", async (c) => {
    await disconnectMcpOAuth(c.req.param("id"));
    return c.json({ ok: true });
  })
  // GitHub device flow: a poll-based alternative to the redirect flow. The device_code stays
  // server-side in the vault.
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
      return c.json({ error: errorMessage(err) }, 502);
    }
  })
  // One poll attempt per call, so a dropped connection just means the next poll picks up.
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
      return c.json({ status: "error", error: errorMessage(err) }, 502);
    }
  });
