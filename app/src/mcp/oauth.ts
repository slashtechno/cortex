// OAuth 2.1 (authorization code + PKCE, dynamic client registration as fallback) for MCP servers
// that need it instead of a static Vault secret. The SDK implements the protocol; this file is
// the `OAuthClientProvider` it needs, backed by one Vault blob per server (`mcp_oauth_state:<id>`)
// because the blob holds bearer and refresh tokens.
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
  // GitHub device flow (githubDeviceAuth.ts): the poll-based alternative to the redirect fields.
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

// Read-modify-write per server, one at a time: concurrent updates (token refresh while a flow
// saves its verifier) would otherwise each start from the same blob and lose one write. An update
// that changes nothing skips the vault write, which re-encrypts the whole vault.
const updateQueues = new Map<string, Promise<unknown>>();

function enqueue(serverId: string, run: () => Promise<void>): Promise<void> {
  const prev = updateQueues.get(serverId) ?? Promise.resolve();
  const next = prev.then(run);
  const tail = next.catch(() => {});
  updateQueues.set(serverId, tail);
  void tail.then(() => {
    if (updateQueues.get(serverId) === tail) updateQueues.delete(serverId);
  });
  return next;
}

function updateState(serverId: string, mutate: (state: StoredOAuthState) => void): Promise<void> {
  return enqueue(serverId, async () => {
    const state = await loadState(serverId);
    const before = JSON.stringify(state);
    mutate(state);
    const after = JSON.stringify(state);
    if (after !== before) await setVaultSecret(vaultKey(serverId), after);
  });
}

function removeState(serverId: string): Promise<void> {
  return enqueue(serverId, async () => void (await deleteVaultSecret(vaultKey(serverId))));
}

function clearPendingDevice(state: StoredOAuthState): void {
  delete state.pendingDeviceCode;
  delete state.pendingDeviceInterval;
  delete state.pendingDeviceExpiresAt;
}

// No fallback: the origin is baked into the redirect_uri at registration, and a wrong guess fails
// every token exchange on mismatch, discovered only mid-flow.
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

// One instance per server per call. `lastAuthorizationUrl` is what routes/mcp.ts's /oauth/start
// returns for the frontend to navigate to.
//
// `interactive` gates starting a new flow. Every other code path builds one of these only to
// refresh a token; without the guard a failed refresh would start a new flow and overwrite the
// PKCE verifier and state of a consent already in progress. Only /oauth/start passes true;
// elsewhere `state()` throws.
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
      // Public client; if a server insists on a secret, DCR returns one and the SDK uses it.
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
    await updateState(this.serverId, (s) => void (s.pendingState = state));
    return state;
  }

  async clientInformation() {
    return (await loadState(this.serverId)).clientInformation;
  }

  async saveClientInformation(info: OAuthClientInformationFull) {
    await updateState(this.serverId, (s) => void (s.clientInformation = info));
  }

  async tokens() {
    return (await loadState(this.serverId)).tokens;
  }

  async saveTokens(tokens: OAuthTokens) {
    await updateState(this.serverId, (s) => void (s.tokens = tokens));
  }

  async redirectToAuthorization(url: URL) {
    this.lastAuthorizationUrl = url.toString();
  }

  async saveCodeVerifier(codeVerifier: string) {
    await updateState(this.serverId, (s) => void (s.pendingCodeVerifier = codeVerifier));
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
      await removeState(this.serverId);
      return;
    }
    await updateState(this.serverId, (s) => {
      if (scope === "client") delete s.clientInformation;
      if (scope === "tokens") delete s.tokens;
      if (scope === "verifier") delete s.pendingCodeVerifier;
    });
  }
}

// The CSRF defense: routes/mcp.ts's callback checks this before finishAuth(). A login cookie does
// not stop a logged-in browser from completing a flow it did not start via an attacker's link.
export async function verifyPendingState(serverId: string, receivedState: string | undefined): Promise<boolean> {
  const stored = await loadState(serverId);
  return !!receivedState && !!stored.pendingState && receivedState === stored.pendingState;
}

export async function clearPendingOAuthFlow(serverId: string): Promise<void> {
  await updateState(serverId, (s) => {
    delete s.pendingState;
    delete s.pendingCodeVerifier;
  });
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
  await updateState(serverId, (s) => {
    s.pendingDeviceCode = pending.deviceCode;
    s.pendingDeviceInterval = pending.interval;
    s.pendingDeviceExpiresAt = Date.now() + pending.expiresInSeconds * 1000;
  });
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
  await updateState(serverId, (s) => {
    s.tokens = tokens;
    clearPendingDevice(s);
  });
}

export async function clearDeviceFlowPending(serverId: string): Promise<void> {
  await updateState(serverId, clearPendingDevice);
}

// No revocation call: most MCP authorization servers advertise no revocation endpoint.
export async function disconnectMcpOAuth(serverId: string): Promise<void> {
  await removeState(serverId);
}
