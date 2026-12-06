// MCP servers behind the connections port: a fresh client per use over Streamable HTTP, with the URL guard on every request.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { auth, discoverOAuthServerInfo, UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { NeedsAuth, NeedsClient, type CallResult, type ConnectionTarget, type Connections, type RemoteTool } from "../../ports/connections.ts";
import { StoredOAuth } from "./oauth.ts";
import { pollDevice, startDevice } from "./device.ts";
import { guardedFetch as guarded, type Guard } from "../../net/fetch.ts";
import { allowingHost } from "../../net/ssrf.ts";

const OUTPUT_CHARS = 30_000;

/** `transport` replaces HTTP, for tests with an in-process server. */
export function mcp(o: { guard: Guard; transport?: (t: ConnectionTarget) => Transport }): Connections {
  const guardedFetch = guarded(o.guard);
  const fetchFor = (t: ConnectionTarget) => (t.allowHost ? guarded(allowingHost(t.allowHost, async (u) => (await o.guard(u)) as URL)) : guardedFetch);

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
      if (e instanceof UnauthorizedError || e instanceof NeedsAuth || (e instanceof Error && /\b401\b/.test(e.message)))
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
          const output = text.length > OUTPUT_CHARS ? `${text.slice(0, OUTPUT_CHARS)}\n[Cut at ${OUTPUT_CHARS} characters.]` : text;
          return { ok: !r.isError, output };
        },
        signal,
      );
    },

    async authorize(t, redirectUrl) {
      const fetchFn = fetchFor(t);
      const saved = t.oauth.load();
      const info = await discoverOAuthServerInfo(t.url, { fetchFn });
      const meta = info.authorizationServerMetadata as
        | { registration_endpoint?: string; client_id_metadata_document_supported?: boolean; device_authorization_endpoint?: string; token_endpoint?: string }
        | undefined;
      if (!saved.client && meta && !meta.registration_endpoint && !meta.client_id_metadata_document_supported)
        throw new NeedsClient("This server does not register apps itself. Enter the Client ID of an OAuth app made for Cortex.");
      // An entered client signs in by device code when the server offers it: no callback address to register.
      if (saved.clientStatic && saved.client && meta?.device_authorization_endpoint && meta.token_endpoint) {
        const device = await startDevice({
          endpoint: meta.device_authorization_endpoint,
          tokenEndpoint: meta.token_endpoint,
          client: saved.client as { client_id: string },
          ...(info.resourceMetadata?.scopes_supported?.length ? { scope: info.resourceMetadata.scopes_supported.join(" ") } : {}),
          fetch: fetchFn,
          now: Date.now(),
        });
        t.oauth.save({ ...t.oauth.load(), tokens: undefined, device });
        return { device };
      }
      const provider = new StoredOAuth(t.oauth, redirectUrl, true);
      t.oauth.save({ ...t.oauth.load(), redirectUrl, device: undefined });
      const r = await auth(provider, { serverUrl: t.url, fetchFn });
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
      const provider = new StoredOAuth(t.oauth, undefined, true);
      const r = await auth(provider, { serverUrl: t.url, authorizationCode: code, fetchFn: fetchFor(t) });
      if (r !== "AUTHORIZED") throw new NeedsAuth("The authorization server did not accept the code. Try again.");
      t.oauth.save({ ...t.oauth.load(), verifier: undefined, state: undefined });
    },
  };
}
