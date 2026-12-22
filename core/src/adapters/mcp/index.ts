// MCP servers behind the connections port: a fresh client per use over Streamable HTTP, with the guarded fetch on every request.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport, StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { auth, discoverOAuthServerInfo, extractWWWAuthenticateParams, selectResourceURL, UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import { LATEST_PROTOCOL_VERSION } from "@modelcontextprotocol/sdk/types.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { NeedsAuth, NeedsClient, type CallResult, type ConnectionTarget, type Connections, type RemoteTool } from "../../ports/connections.ts";
import { StoredOAuth } from "./oauth.ts";
import { pollDevice, startDevice } from "./device.ts";
import { guardedFetch } from "../../net/fetch.ts";
import type { PickAddress } from "../../net/egressProxy.ts";

/** Where the server's refusal says to sign in, and for what. A server may say it only there, not at a well-known address. */
async function signInHint(url: string, fetchFn: typeof fetch): Promise<{ resourceMetadataUrl?: URL; scope?: string }> {
  const res = await fetchFn(url, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 0, method: "initialize", params: { protocolVersion: LATEST_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: "cortex", version: "0.0.0" } } }),
    signal: AbortSignal.timeout(20_000),
  });
  await res.body?.cancel();
  const { resourceMetadataUrl, scope } = res.status === 401 ? extractWWWAuthenticateParams(res) : {};
  return { ...(resourceMetadataUrl ? { resourceMetadataUrl } : {}), ...(scope ? { scope } : {}) };
}

/** `transport` replaces HTTP, for tests with an in-process server. */
export function mcp(o: { pick?: PickAddress; transport?: (t: ConnectionTarget) => Transport } = {}): Connections {
  const fetchFor = (t: ConnectionTarget) => guardedFetch({ allowHost: t.allowHost, pick: o.pick });

  async function withClient<T>(t: ConnectionTarget, fn: (c: Client) => Promise<T>, signal?: AbortSignal): Promise<T> {
    const transport =
      o.transport?.(t) ??
      new StreamableHTTPClientTransport(new URL(t.url), {
        fetch: fetchFor(t),
        ...(t.headers ? { requestInit: { headers: t.headers } } : {}),
        ...(t.oauth ? { authProvider: new StoredOAuth(t.oauth, undefined, false) } : {}),
      });
    const client = new Client({ name: "cortex", version: "0.0.0" });
    try {
      await client.connect(transport, signal ? { signal } : undefined);
      return await fn(client);
    } catch (e) {
      if (e instanceof UnauthorizedError || e instanceof NeedsAuth || (e instanceof StreamableHTTPError && e.code === 401))
        throw new NeedsAuth("The server wants authorization. Authorize this connection in Settings, Connections.");
      throw e;
    } finally {
      await client.close().catch(() => {});
    }
  }

  return {
    listTools(t, signal) {
      return withClient(
        t,
        async (c) => {
          const out: RemoteTool[] = [];
          let cursor: string | undefined;
          do {
            const page = await c.listTools(cursor ? { cursor } : undefined, signal ? { signal } : undefined);
            for (const tool of page.tools) {
              const a = tool.annotations ?? {};
              const readOnly = a.readOnlyHint === true;
              out.push({
                name: tool.name,
                description: tool.description ?? tool.title ?? "",
                schema: tool.inputSchema as Record<string, unknown>,
                readOnly,
                // MCP's defaults for a tool that may write: destructive and open-world unless it says otherwise.
                destructive: !readOnly && a.destructiveHint !== false,
                openWorld: !readOnly && a.openWorldHint !== false,
              });
            }
            cursor = page.nextCursor;
          } while (cursor);
          return out;
        },
        signal,
      );
    },

    call(t, tool, args, signal): Promise<CallResult> {
      return withClient(
        t,
        async (c) => {
          const r = await c.callTool({ name: tool, arguments: args }, undefined, { signal });
          const parts = Array.isArray(r.content) ? r.content : [];
          const text =
            parts.map((p: { type: string; text?: string }) => (p.type === "text" ? (p.text ?? "") : JSON.stringify(p))).join("\n") ||
            (r.structuredContent ? JSON.stringify(r.structuredContent) : "(no output)");
          // The loop caps the result and saves the rest to a file.
          return { ok: !r.isError, output: text };
        },
        signal,
      );
    },

    async authorize(t, redirectUrl) {
      const fetchFn = fetchFor(t);
      const saved = t.oauth.load();
      const hint = await signInHint(t.url, fetchFn);
      const info = await discoverOAuthServerInfo(t.url, { ...hint, fetchFn });
      const meta = info.authorizationServerMetadata as { registration_endpoint?: string; device_authorization_endpoint?: string; token_endpoint?: string } | undefined;
      if (!saved.client && meta && !meta.registration_endpoint) throw new NeedsClient("This server does not register apps itself. Enter the Client ID of an OAuth app made for Cortex.");
      const provider = new StoredOAuth(t.oauth, redirectUrl, true);
      // An entered client signs in by device code when the server offers it: no callback address to register.
      if (saved.clientStatic && saved.client && meta?.device_authorization_endpoint && meta.token_endpoint) {
        // Refuses a server that names another one's tokens.
        await selectResourceURL(t.url, provider, info.resourceMetadata);
        const scope = hint.scope ?? info.resourceMetadata?.scopes_supported?.join(" ");
        const device = await startDevice({
          endpoint: meta.device_authorization_endpoint,
          tokenEndpoint: meta.token_endpoint,
          client: saved.client as { client_id: string },
          ...(scope ? { scope } : {}),
          ...(info.resourceMetadata ? { resource: info.resourceMetadata.resource } : {}),
          fetch: fetchFn,
          now: Date.now(),
        });
        if (device) {
          // The SDK reads the address even to refresh a token.
          t.oauth.save({ ...t.oauth.load(), tokens: undefined, redirectUrl, device });
          return { device };
        }
      }
      t.oauth.save({ ...t.oauth.load(), redirectUrl, device: undefined });
      const r = await auth(provider, { ...hint, serverUrl: t.url, fetchFn });
      return r === "AUTHORIZED" || !provider.authorizationUrl ? null : { url: provider.authorizationUrl };
    },

    async pollAuthorize(t) {
      const s = t.oauth.load();
      if (!s.device || !s.client) throw new NeedsAuth("No sign-in is in progress. Start again.");
      const r = await pollDevice(s.device, s.client as { client_id: string }, fetchFor(t));
      if ("tokens" in r) t.oauth.save({ ...t.oauth.load(), tokens: r.tokens, device: undefined });
      else if (r.wait !== s.device) t.oauth.save({ ...t.oauth.load(), device: r.wait });
      return "tokens" in r;
    },

    async finishAuthorize(t, code) {
      const fetchFn = fetchFor(t);
      const provider = new StoredOAuth(t.oauth, undefined, true);
      const r = await auth(provider, { ...(await signInHint(t.url, fetchFn)), serverUrl: t.url, authorizationCode: code, fetchFn });
      if (r !== "AUTHORIZED") throw new NeedsAuth("The authorization server did not accept the code. Try again.");
      t.oauth.save({ ...t.oauth.load(), verifier: undefined, state: undefined });
    },
  };
}
