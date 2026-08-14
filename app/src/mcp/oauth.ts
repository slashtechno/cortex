// OAuth 2.1 (authorization code + PKCE, dynamic client registration as
// fallback) for MCP servers that require it instead of a static Vault
// secret — see registry.ts's McpServerEntry.authMode and routes/mcp.ts's
// /mcp/servers/:id/oauth/* endpoints. Confirmed against
// https://modelcontextprotocol.io/specification/draft/basic/authorization:
// OAuth 2.1, RFC 9728 protected-resource discovery, RFC 8414/OIDC
// authorization-server discovery, RFC 7591 dynamic client registration as
// the fallback when the server doesn't support Client ID Metadata
// Documents. All of that is implemented by
// @modelcontextprotocol/sdk/client/auth.js already (already a dependency,
// used by mcp/client.ts for the plain MCP client) — this file is just the
// `OAuthClientProvider` the SDK's `auth()`/`StreamableHTTPClientTransport`
// need, wired to this app's storage.
//
// Storage: one JSON blob per server in Vault (app/src/vault/vault.ts),
// keyed `mcp_oauth_state:<id>` — never headers.ts/config.toml, since this
// blob holds real bearer/refresh tokens and (for servers that fall back to
// DCR) a client_secret. Vault is a flat Record<string,string>, so this key
// shows up alongside named secrets on the Vault page; that's an accepted,
// low-risk cosmetic leak (key name only, never a value) rather than a
// reason to build a second storage mechanism for one feature.
import { randomBytes } from "node:crypto";
import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import type { OAuthClientInformationFull, OAuthClientMetadata, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import { deleteVaultSecret, getVaultSecret, setVaultSecret } from "../vault/vault.ts";

function vaultKey(serverId: string): string {
  return `mcp_oauth_state:${serverId}`;
}

interface StoredOAuthState {
  clientInformation?: OAuthClientInformationFull;
  tokens?: OAuthTokens;
  pendingCodeVerifier?: string;
  pendingState?: string;
}

async function loadState(serverId: string): Promise<StoredOAuthState> {
  const raw = await getVaultSecret(vaultKey(serverId));
  if (!raw) return {};
  try {
    return JSON.parse(raw) as StoredOAuthState;
  } catch {
    return {};
  }
}

async function saveState(serverId: string, state: StoredOAuthState): Promise<void> {
  await setVaultSecret(vaultKey(serverId), JSON.stringify(state));
}

// No CORTEX_PUBLIC_URL fallback (e.g. to WEB_ORIGIN/localhost) on purpose:
// this value gets baked into the redirect_uri sent at registration time to
// the remote authorization server, and a wrong guess here means every
// later token exchange fails on redirect_uri mismatch, discovered only
// mid-flow. Loud failure at connect time beats a silent wrong default.
export function requirePublicOrigin(): string {
  const url = process.env.CORTEX_PUBLIC_URL;
  if (!url) {
    throw new Error(
      "CORTEX_PUBLIC_URL is not set — required to build the OAuth redirect_uri a remote authorization " +
        "server calls back into. Set it to this cortex instance's public origin (the one web/Caddy serves " +
        "the app at), e.g. https://cortex.example.com, and see .env.example."
    );
  }
  return url.replace(/\/$/, "");
}

// One instance per server per call — cheap, stateless except for
// `lastAuthorizationUrl`, which routes/mcp.ts's /oauth/start reads after
// driving the SDK's `auth()` to REDIRECT (see that route for why: a Hono
// handler can't itself perform a browser redirect on the user's behalf
// mid-function, so the URL is captured here and handed back to the
// frontend, which does the real top-level navigation).
//
// `interactive` gates whether this provider is allowed to overwrite the
// pending PKCE verifier/state at all. Every non-OAuth-connect code path
// that touches an "oauth" server also constructs one of these (loadAllMcpTools,
// on every scheduler tick and heartbeat, and the "test connection" button)
// to attempt a normal connect/refresh — if refresh fails or there's no
// token yet, the SDK's `auth()` falls through to starting a *new*
// authorization flow, which would silently clobber the verifier/state a
// concurrent /oauth/start call just wrote while the user is mid-consent on
// the remote server, breaking that flow with a non-deterministic "state
// mismatch". Only /oauth/start constructs the provider with
// `interactive: true`; everywhere else `state()` throws instead of
// starting a fresh flow, and the resulting error is exactly the
// actionable one loadServerTools already surfaces per-server.
export class CortexOAuthClientProvider implements OAuthClientProvider {
  lastAuthorizationUrl: string | undefined;

  constructor(
    private readonly serverId: string,
    private readonly interactive: boolean = false
  ) {}

  get redirectUrl(): string {
    return `${requirePublicOrigin()}/api/mcp/oauth/callback/${encodeURIComponent(this.serverId)}`;
  }

  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: "Cortex",
      redirect_uris: [this.redirectUrl],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      // Public client — Cortex runs entirely server-side (this is `app`,
      // never the browser), but it has no way to keep a DCR-issued
      // client_secret confidential from the *remote* authorization server
      // operator any better than "none" already implies, and many
      // MCP-oriented authorization servers only support public clients
      // (no PKCE-plus-secret story). If a server insists on a secret, DCR
      // still hands one back and selectClientAuthMethod (SDK) picks it up
      // via the returned token_endpoint_auth_method automatically.
      token_endpoint_auth_method: "none",
    };
  }

  async state(): Promise<string> {
    if (!this.interactive) {
      throw new Error(
        `MCP server "${this.serverId}" is not connected via OAuth (or its refresh token expired/was revoked) — ` +
          "reconnect it from the MCP page."
      );
    }
    const state = randomBytes(24).toString("hex");
    const stored = await loadState(this.serverId);
    stored.pendingState = state;
    await saveState(this.serverId, stored);
    return state;
  }

  async clientInformation() {
    return (await loadState(this.serverId)).clientInformation;
  }

  async saveClientInformation(info: OAuthClientInformationFull) {
    const stored = await loadState(this.serverId);
    stored.clientInformation = info;
    await saveState(this.serverId, stored);
  }

  async tokens() {
    return (await loadState(this.serverId)).tokens;
  }

  async saveTokens(tokens: OAuthTokens) {
    const stored = await loadState(this.serverId);
    stored.tokens = tokens;
    await saveState(this.serverId, stored);
  }

  async redirectToAuthorization(url: URL) {
    this.lastAuthorizationUrl = url.toString();
  }

  async saveCodeVerifier(codeVerifier: string) {
    const stored = await loadState(this.serverId);
    stored.pendingCodeVerifier = codeVerifier;
    await saveState(this.serverId, stored);
  }

  async codeVerifier() {
    const stored = await loadState(this.serverId);
    if (!stored.pendingCodeVerifier) {
      throw new Error(`No pending OAuth code verifier for MCP server "${this.serverId}" — start the connection again.`);
    }
    return stored.pendingCodeVerifier;
  }

  async invalidateCredentials(scope: "all" | "client" | "tokens" | "verifier" | "discovery") {
    if (scope === "all") {
      await deleteVaultSecret(vaultKey(this.serverId));
      return;
    }
    const stored = await loadState(this.serverId);
    if (scope === "client") delete stored.clientInformation;
    if (scope === "tokens") delete stored.tokens;
    if (scope === "verifier") delete stored.pendingCodeVerifier;
    await saveState(this.serverId, stored);
  }
}

// routes/mcp.ts's callback handler checks this BEFORE calling
// transport.finishAuth() — the actual CSRF defense for the flow. The
// callback route sits behind requireAuth too (a logged-out browser can't
// reach it at all — SameSite=Lax still attaches the session cookie on this
// top-level cross-site redirect, so that's real defense, not decorative),
// but state is what stops a *logged-in* user's browser from completing a
// flow it didn't start (e.g. an attacker-supplied callback link).
export async function verifyPendingState(serverId: string, receivedState: string | undefined): Promise<boolean> {
  const stored = await loadState(serverId);
  return !!receivedState && !!stored.pendingState && receivedState === stored.pendingState;
}

export async function clearPendingOAuthFlow(serverId: string): Promise<void> {
  const stored = await loadState(serverId);
  delete stored.pendingState;
  delete stored.pendingCodeVerifier;
  await saveState(serverId, stored);
}

export async function isMcpOAuthConnected(serverId: string): Promise<boolean> {
  return !!(await loadState(serverId)).tokens?.access_token;
}

// No revocation call to the authorization server — most MCP-oriented ASes
// don't advertise a revocation_endpoint, and the token becomes useless to
// Cortex the moment this blob is gone regardless. Deliberately left out,
// proportionate to a single-user app: see the report for the fuller list
// of scope cut for the same reason.
export async function disconnectMcpOAuth(serverId: string): Promise<void> {
  await deleteVaultSecret(vaultKey(serverId));
}
