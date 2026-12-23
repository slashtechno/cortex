// MCP servers behind the connections port: a fresh client per use over Streamable HTTP, with the guarded fetch on every request.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport, StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { auth, discoverOAuthServerInfo, extractWWWAuthenticateParams, selectResourceURL, UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import { OAuthError } from "@modelcontextprotocol/sdk/server/auth/errors.js";
import { ErrorCode, LATEST_PROTOCOL_VERSION, McpError } from "@modelcontextprotocol/sdk/types.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { NeedsAuth, type CallResult, type ConnectionTarget, type Connections, type OAuthStore, type RemoteTool } from "../../ports/connections.ts";
import { StoredOAuth } from "./oauth.ts";
import { pollDevice, startDevice } from "./device.ts";
import { guardedFetch } from "../../net/fetch.ts";
import type { PickAddress } from "../../net/egressProxy.ts";

/** Named alike, so the user's own Authorization takes the place of the sign-in's. */
const lower = (h: Record<string, string> = {}) => Object.fromEntries(new Headers(h));

/** Where the server's refusal says to sign in, and for what. A server may say it only there, not at a well-known address. */
async function signInHint({ url, headers }: ConnectionTarget, fetchFn: typeof fetch): Promise<{ resourceMetadataUrl?: URL; scope?: string }> {
  const res = await fetchFn(url, {
    method: "POST",
    headers: { ...headers, "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 0, method: "initialize", params: { protocolVersion: LATEST_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: "cortex", version: "0.0.0" } } }),
    signal: AbortSignal.timeout(20_000),
  });
  await res.body?.cancel();
  const { resourceMetadataUrl, scope } = res.status === 401 ? extractWWWAuthenticateParams(res) : {};
  return { ...(resourceMetadataUrl ? { resourceMetadataUrl } : {}), ...(scope ? { scope } : {}) };
}

type Part = { type: string; text?: string; data?: string; mimeType?: string; resource?: { text?: string; blob?: string; mimeType?: string; uri?: string } };
/** One part of a result as text. Encoded bytes would only fill the model's window, so they are named. */
function said(p: Part): string {
  if (p.type === "text") return p.text ?? "";
  if (p.data !== undefined) return `[${p.type}, ${p.mimeType ?? "unknown type"}, not shown]`;
  if (p.resource?.blob !== undefined) return `[${p.resource.uri ?? "file"}, ${p.resource.mimeType ?? "unknown type"}, not shown]`;
  return p.resource?.text ?? JSON.stringify(p);
}

/** `transport` replaces HTTP, for tests with an in-process server. */
export function mcp(o: { pick?: PickAddress; transport?: (t: ConnectionTarget) => Transport } = {}): Connections {
  const fetchFor = (t: ConnectionTarget) => guardedFetch({ allowHost: t.allowHost, pick: o.pick });

  const renewing = new Map<string, Promise<void>>();
  /** Gets a new access token, one at a time for a server: many cancel a refresh token once it is used, and take a second use for theft. */
  async function renew(t: ConnectionTarget & { oauth: OAuthStore }, used: unknown) {
    const turn = (renewing.get(t.url) ?? Promise.resolve())
      .catch(() => {})
      .then(async () => {
        if (t.oauth.load().tokens?.access_token !== used) return;
        const fetchFn = fetchFor(t);
        await auth(new StoredOAuth(t.oauth, undefined, false), { ...(await signInHint(t, fetchFn)), serverUrl: t.url, fetchFn });
      });
    renewing.set(t.url, turn);
    await turn.finally(() => renewing.get(t.url) === turn && renewing.delete(t.url));
  }

  /** A server that refuses the access token did nothing yet, so what was asked is asked again with a new one. */
  async function withClient<T>(t: ConnectionTarget, fn: (c: Client) => Promise<T>, signal?: AbortSignal): Promise<T> {
    const used = t.oauth?.load().tokens?.access_token;
    try {
      return await once(t, used, fn, signal);
    } catch (e) {
      if (!(e instanceof NeedsAuth) || !t.oauth || !used) throw e;
      await renew({ ...t, oauth: t.oauth }, used);
      return once(t, t.oauth.load().tokens?.access_token, fn, signal);
    }
  }

  async function once<T>(t: ConnectionTarget, access: unknown, fn: (c: Client) => Promise<T>, signal?: AbortSignal): Promise<T> {
    const transport =
      o.transport?.(t) ??
      new StreamableHTTPClientTransport(new URL(t.url), {
        fetch: fetchFor(t),
        requestInit: { headers: { ...(access ? { authorization: `Bearer ${access}` } : {}), ...lower(t.headers) } },
      });
    const client = new Client({ name: "cortex", version: "0.0.0" });
    try {
      await client.connect(transport, signal ? { signal } : undefined);
      return await fn(client);
    } catch (e) {
      if (e instanceof UnauthorizedError || e instanceof NeedsAuth || (e instanceof StreamableHTTPError && e.code === 401))
        throw lower(t.headers).authorization
          ? new NeedsAuth("The server refused the Authorization header. Change it in Settings, Connections.", "needs_header")
          : new NeedsAuth("The server wants a sign-in. Sign in to this connection in Settings, Connections.");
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

    call(t, tool, args, signal, timeout): Promise<CallResult> {
      return withClient(
        t,
        async (c) => {
          const r = await c.callTool({ name: tool, arguments: args }, undefined, { signal, ...(timeout ? { timeout } : {}) }).catch((e) => {
            if (e instanceof McpError && e.code === ErrorCode.RequestTimeout) throw new Error(`No answer in ${(timeout ?? 60_000) / 60_000} min (Settings, Limits). It may have run.`);
            throw e;
          });
          const parts = Array.isArray(r.content) ? r.content : [];
          const text = parts.map(said).join("\n") || (r.structuredContent ? JSON.stringify(r.structuredContent) : "(no output)");
          // The loop caps the result and saves the rest to a file.
          return { ok: !r.isError, output: text };
        },
        signal,
      );
    },

    async authorize(t, redirectUrl) {
      const fetchFn = fetchFor(t);
      const was = t.oauth.load();
      // A client Cortex registered for another of its addresses cannot come back to this one.
      if (was.client && !was.clientStatic && was.redirectUrl !== redirectUrl) t.oauth.save({});
      const saved = t.oauth.load();
      const hint = await signInHint(t, fetchFn);
      const info = await discoverOAuthServerInfo(t.url, { ...hint, fetchFn });
      const meta = info.authorizationServerMetadata as { registration_endpoint?: string; device_authorization_endpoint?: string; token_endpoint?: string } | undefined;
      if (!saved.client && meta && !meta.registration_endpoint) throw new NeedsAuth("This server signs in only an OAuth app you make. Enter its client ID.", "needs_client");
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
      const r = await auth(provider, { ...hint, serverUrl: t.url, fetchFn }).catch((e) => {
        if (!info.resourceMetadata && !meta) throw new NeedsAuth("This server has no sign-in, and it refused these headers.", "needs_header");
        // Some name a registration address and still take only apps they know.
        if (e instanceof OAuthError && !t.oauth.load().client) throw new NeedsAuth("This server would not register Cortex. Enter the client ID of an OAuth app you make.", "needs_client");
        throw e;
      });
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
      const r = await auth(provider, { ...(await signInHint(t, fetchFn)), serverUrl: t.url, authorizationCode: code, fetchFn });
      if (r !== "AUTHORIZED") throw new NeedsAuth("The authorization server did not accept the code. Try again.");
      t.oauth.save({ ...t.oauth.load(), verifier: undefined, state: undefined });
    },
  };
}
