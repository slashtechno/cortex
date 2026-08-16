// OAuth 2.1 (authorization code + PKCE, dynamic client registration as fallback) for MCP
// servers that require it instead of a static Vault secret. The protocol flow is implemented
// by @modelcontextprotocol/sdk/client/auth.js — this file is just the `OAuthClientProvider`
// the SDK's `auth()`/`StreamableHTTPClientTransport` need, wired to this app's storage.
//
// Storage: one JSON blob per server in Vault, keyed `mcp_oauth_state:<id>` — never
// headers.ts/config.toml, since this blob holds real bearer/refresh tokens and a client_secret.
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
  // GitHub device flow (githubDeviceAuth.ts) — a poll-based alternative to
  // the redirect-based fields above, same vault blob/tokens shape.
  pendingDeviceCode?: string;
  pendingDeviceInterval?: number;
  pendingDeviceExpiresAt?: number;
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

// No fallback on purpose: this gets baked into the redirect_uri at registration time, and a
// wrong guess means every token exchange fails on mismatch, discovered only mid-flow.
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

// One instance per server per call — cheap, stateless except for `lastAuthorizationUrl`,
// which routes/mcp.ts's /oauth/start reads after driving the SDK's `auth()` to REDIRECT (a
// Hono handler can't itself redirect the browser mid-function, so the frontend does the
// real navigation with this captured URL).
//
// `interactive` gates whether this provider may overwrite the pending PKCE verifier/state.
// Every non-connect code path that touches an "oauth" server also constructs one of these to
// attempt a normal refresh — without this guard, a failed refresh would fall through to
// starting a *new* auth flow and clobber the verifier/state a concurrent /oauth/start call
// just wrote mid-consent, breaking it with a nondeterministic "state mismatch". Only
// /oauth/start passes `interactive: true`; everywhere else `state()` throws instead.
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
      // Public client: many MCP-oriented authorization servers only support this. If a server
      // insists on a secret, DCR still hands one back and the SDK picks it up automatically.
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

// The actual CSRF defense for the flow — routes/mcp.ts's callback handler checks this before
// calling transport.finishAuth(). requireAuth alone isn't enough: it stops a logged-out
// browser, but state is what stops a *logged-in* user's browser completing a flow it didn't
// start (e.g. an attacker-supplied callback link).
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

export async function getStoredAccessToken(serverId: string): Promise<string | undefined> {
  return (await loadState(serverId)).tokens?.access_token;
}

export async function saveDeviceFlowPending(
  serverId: string,
  pending: { deviceCode: string; interval: number; expiresInSeconds: number }
): Promise<void> {
  const stored = await loadState(serverId);
  stored.pendingDeviceCode = pending.deviceCode;
  stored.pendingDeviceInterval = pending.interval;
  stored.pendingDeviceExpiresAt = Date.now() + pending.expiresInSeconds * 1000;
  await saveState(serverId, stored);
}

export async function getDeviceFlowPending(
  serverId: string
): Promise<{ deviceCode: string; interval: number } | undefined> {
  const stored = await loadState(serverId);
  if (!stored.pendingDeviceCode || !stored.pendingDeviceExpiresAt) return undefined;
  if (Date.now() > stored.pendingDeviceExpiresAt) return undefined;
  return { deviceCode: stored.pendingDeviceCode, interval: stored.pendingDeviceInterval ?? 5 };
}

export async function saveDeviceFlowTokens(serverId: string, tokens: OAuthTokens): Promise<void> {
  const stored = await loadState(serverId);
  stored.tokens = tokens;
  delete stored.pendingDeviceCode;
  delete stored.pendingDeviceInterval;
  delete stored.pendingDeviceExpiresAt;
  await saveState(serverId, stored);
}

export async function clearDeviceFlowPending(serverId: string): Promise<void> {
  const stored = await loadState(serverId);
  delete stored.pendingDeviceCode;
  delete stored.pendingDeviceInterval;
  delete stored.pendingDeviceExpiresAt;
  await saveState(serverId, stored);
}

// No revocation call to the authorization server — most MCP-oriented ASes don't advertise a
// revocation_endpoint, and the token becomes useless to Cortex the moment this blob is gone.
export async function disconnectMcpOAuth(serverId: string): Promise<void> {
  await deleteVaultSecret(vaultKey(serverId));
}
