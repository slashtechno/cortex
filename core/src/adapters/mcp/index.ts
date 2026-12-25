// MCP servers behind the connections port: a fresh client per use over Streamable HTTP, with the guarded fetch on every request.
import type { GivenFile } from "../../ports/box.ts";
import { nameIn } from "../../net/fileNames.ts";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport, StreamableHTTPError } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { auth, discoverOAuthServerInfo, extractWWWAuthenticateParams, selectResourceURL, UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import { OAuthError } from "@modelcontextprotocol/sdk/server/auth/errors.js";
import { ErrorCode, LATEST_PROTOCOL_VERSION, McpError } from "@modelcontextprotocol/sdk/types.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { NeedsAuth, type CallResult, type ConnectionTarget, type Connections, type RemoteTool, type SignInTarget } from "../../ports/connections.ts";
import { StoredOAuth } from "./oauth.ts";
import { pollDevice, startDevice } from "./device.ts";
import { guardedFetch } from "../../net/fetch.ts";
import type { PickAddress } from "../../net/egressProxy.ts";

/** Named alike, so the user's own Authorization takes the place of the sign-in's. */
const lower = (h: Record<string, string> = {}) => Object.fromEntries(new Headers(h));

const refused = (t: ConnectionTarget) =>
  new NeedsAuth(`The server refused ${lower(t.headers).authorization ? "the Authorization header" : "the connection"}. Connect it again in Settings, Connections.`);

/** Where the server's refusal says to sign in, and for what. A server may say it only there, not at a well-known address. */
async function signInHint({ url, headers }: ConnectionTarget, fetchFn: typeof fetch): Promise<{ resourceMetadataUrl?: URL; scope?: string }> {
  const res = await fetchFn(url, {
    method: "POST",
    headers: { ...headers, "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 0, method: "initialize", params: { protocolVersion: LATEST_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: "cortex", version: "0.0.0" } } }),
    signal: AbortSignal.timeout(20_000),
  });
  await res.body?.cancel();
  return res.status === 401 ? extractWWWAuthenticateParams(res) : {};
}

type Part = { type: string; text?: string; data?: string; mimeType?: string; resource?: { text?: string; blob?: string; mimeType?: string; uri?: string } };
/** The file a part carries: an image, a sound or an embedded resource. */
function fileOf(p: Part): GivenFile | null {
  const encoded = p.data ?? p.resource?.blob;
  if (encoded === undefined) return null;
  const uri = p.resource?.uri;
  return { name: uri ? nameIn(uri) : p.type, type: p.mimeType ?? p.resource?.mimeType ?? "", data: new Uint8Array(Buffer.from(encoded, "base64")) };
}
/** One part of a result as text. Encoded bytes would only fill the model's window, so a file is named. */
function said(p: Part, file: GivenFile | null): string {
  if (p.type === "text") return p.text ?? "";
  if (file) return `[${p.resource?.uri ?? p.type}, ${file.type || "unknown type"}, ${file.data.length} bytes]`;
  return p.resource?.text ?? JSON.stringify(p);
}

/** `transport` replaces HTTP, for tests with an in-process server. */
export function mcp(o: { pick?: PickAddress; transport?: (t: ConnectionTarget) => Transport } = {}): Connections {
  const fetchFn = guardedFetch({ pick: o.pick });

  const renewing = new Map<string, Promise<void>>();
  /** Gets a new access token, one at a time for a server: many cancel a refresh token once it is used, and take a second use for theft. */
  async function renew(t: SignInTarget, used: unknown) {
    const turn = (renewing.get(t.url) ?? Promise.resolve())
      .catch(() => {})
      .then(async () => {
        if (t.oauth.load().tokens?.access_token !== used) return;
        await auth(new StoredOAuth(t.oauth, undefined, false), { ...(await signInHint(t, fetchFn)), serverUrl: t.url, fetchFn });
      });
    renewing.set(t.url, turn);
    await turn.finally(() => renewing.get(t.url) === turn && renewing.delete(t.url));
  }

  /** A server that refuses the access token did nothing yet, so what was asked is asked again with a new one. */
  async function withClient<T>(t: ConnectionTarget, fn: (c: Client) => Promise<T>, signal?: AbortSignal): Promise<T> {
    const used = lower(t.headers).authorization ? undefined : t.oauth?.load().tokens?.access_token;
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
        fetch: fetchFn,
        requestInit: { headers: { ...(access ? { authorization: `Bearer ${access}` } : {}), ...lower(t.headers) } },
      });
    const client = new Client({ name: "cortex", version: "0.0.0" });
    try {
      await client.connect(transport, signal ? { signal } : undefined);
      return await fn(client);
    } catch (e) {
      if (e instanceof UnauthorizedError || e instanceof NeedsAuth || (e instanceof StreamableHTTPError && e.code === 401)) throw refused(t);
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
              // MCP's defaults: a tool that may write destroys data and reaches outside its service unless it says otherwise. The reviewer still checks one that says so.
              const harmless = a.destructiveHint === false && a.openWorldHint === false;
              out.push({
                name: tool.name,
                description: tool.description ?? tool.title ?? "",
                schema: tool.inputSchema as Record<string, unknown>,
                readOnly,
                inAuto: readOnly ? "run" : harmless ? "review" : "ask",
              });
            }
            cursor = page.nextCursor;
          } while (cursor);
          return out;
        },
        signal,
      );
    },

    call(t, tool, args, { signal, timeoutMs: timeout }): Promise<CallResult> {
      return withClient(
        t,
        async (c) => {
          const r = await c.callTool({ name: tool, arguments: args }, undefined, { signal, ...(timeout ? { timeout } : {}) }).catch((e) => {
            if (e instanceof McpError && e.code === ErrorCode.RequestTimeout) throw new Error(`No answer in ${(timeout ?? 60_000) / 60_000} min (Settings, Limits). It may have run.`);
            throw e;
          });
          const parts = Array.isArray(r.content) ? r.content : [];
          const carried = parts.map(fileOf);
          const text = parts.map((p, i) => said(p, carried[i]!)).join("\n") || (r.structuredContent ? JSON.stringify(r.structuredContent) : "(no output)");
          // The loop caps the result and saves the rest to a file.
          const files = carried.filter((f) => f !== null);
          return { ok: !r.isError, output: text, ...(files.length ? { files } : {}) };
        },
        signal,
      );
    },

    async authorize(t, redirectUrl) {
      // The user's own header would be sent instead of any token from here.
      if (lower(t.headers).authorization) throw refused(t);
      const was = t.oauth.load();
      // A client Cortex registered for another of its addresses cannot come back to this one.
      if (was.client && !was.clientStatic && was.redirectUrl !== redirectUrl) t.oauth.save({});
      const saved = t.oauth.load();
      const hint = await signInHint(t, fetchFn);
      const info = await discoverOAuthServerInfo(t.url, { ...hint, fetchFn });
      const meta = info.authorizationServerMetadata as { registration_endpoint?: string; device_authorization_endpoint?: string; token_endpoint?: string } | undefined;
      if (!saved.client && meta && !meta.registration_endpoint) throw new NeedsAuth("This server needs the client ID of an OAuth app you make there.");
      const provider = new StoredOAuth(t.oauth, redirectUrl, true);
      // An entered client signs in by device code when the server offers it: no callback address to register.
      if (saved.clientStatic && saved.client && meta?.device_authorization_endpoint && meta.token_endpoint) {
        // Refuses a server that names another one's tokens.
        await selectResourceURL(t.url, provider, info.resourceMetadata);
        const device = await startDevice({
          endpoint: meta.device_authorization_endpoint,
          tokenEndpoint: meta.token_endpoint,
          client: saved.client as { client_id: string },
          scope: hint.scope ?? info.resourceMetadata?.scopes_supported?.join(" "),
          resource: info.resourceMetadata?.resource,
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
        if (!info.resourceMetadata && !meta) throw new NeedsAuth(t.headers ? "The server refused these headers." : "This server has no sign-in. Add the header it expects, usually Authorization.");
        // Some name a registration address and still take only apps they know.
        if (e instanceof OAuthError && !t.oauth.load().client) throw new NeedsAuth("This server would not register Cortex. It needs the client ID of an OAuth app you make there.");
        throw e;
      });
      return r === "AUTHORIZED" || !provider.authorizationUrl ? null : { url: provider.authorizationUrl };
    },

    async pollAuthorize(t) {
      const s = t.oauth.load();
      if (!s.device || !s.client) throw new NeedsAuth("No sign-in is in progress. Start again.");
      const r = await pollDevice(s.device, s.client as { client_id: string }, fetchFn);
      if ("tokens" in r) t.oauth.save({ ...t.oauth.load(), tokens: r.tokens, device: undefined });
      else if (r.wait !== s.device) t.oauth.save({ ...t.oauth.load(), device: r.wait });
      return "tokens" in r;
    },

    async finishAuthorize(t, code) {
      const provider = new StoredOAuth(t.oauth, undefined, true);
      const r = await auth(provider, { ...(await signInHint(t, fetchFn)), serverUrl: t.url, authorizationCode: code, fetchFn });
      if (r !== "AUTHORIZED") throw new NeedsAuth("The authorization server did not accept the code. Try again.");
      t.oauth.save({ ...t.oauth.load(), verifier: undefined, state: undefined });
    },
  };
}
