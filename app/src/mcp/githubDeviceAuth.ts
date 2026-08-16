// GitHub's OAuth device flow (RFC 8628) — the auth mechanism for the built-in "github" MCP
// server (registry.ts's BUILTIN_SERVERS). Distinct from mcp/oauth.ts's authorization-code +
// PKCE + DCR flow: GitHub's own authorization server doesn't support dynamic client
// registration, but device flow needs no redirect_uri and (per GitHub's docs) no
// client_secret even to refresh a device-flow-issued token, so a single public client_id
// can ship in config.toml and work for every self-hosted instance.
import { loadConfig } from "../config/load.ts";
import type { OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";

const DEVICE_CODE_URL = "https://github.com/login/device/code";
const TOKEN_URL = "https://github.com/login/oauth/access_token";
// No "repo" here on purpose — that classic scope grants full read/write (code, issues, PRs,
// webhooks, deploy keys, ...), and this connects to GitHub's own read-only MCP endpoint
// (/mcp/readonly). For a GitHub App (this client_id's type), actual access is governed by the
// App's own Repository permissions on github.com, not this scope string — GitHub Apps ignore
// OAuth scope entirely for the device/user-token flow. Set those permissions to Read-only.
const DEFAULT_SCOPE = "read:org read:user";

export async function resolveGithubClientId(): Promise<string> {
  const config = await loadConfig();
  const clientId = process.env.CORTEX_GITHUB_OAUTH_CLIENT_ID || config.github?.oauth_client_id;
  if (!clientId) {
    throw new Error(
      "No GitHub OAuth client_id configured — set [github].oauth_client_id in config.toml/data/config.toml " +
        "or CORTEX_GITHUB_OAUTH_CLIENT_ID."
    );
  }
  return clientId;
}

export interface DeviceCodeResult {
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  verificationUriComplete?: string;
  expiresInSeconds: number;
  intervalSeconds: number;
}

export async function requestDeviceCode(): Promise<DeviceCodeResult> {
  const config = await loadConfig();
  const clientId = await resolveGithubClientId();
  const scope = config.github?.oauth_scope ?? DEFAULT_SCOPE;
  const res = await fetch(DEVICE_CODE_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ client_id: clientId, scope }),
  });
  const body = (await res.json()) as Record<string, unknown>;
  if (!res.ok || typeof body.device_code !== "string") {
    throw new Error(`GitHub device code request failed: ${JSON.stringify(body)}`);
  }
  return {
    deviceCode: body.device_code,
    userCode: String(body.user_code),
    verificationUri: String(body.verification_uri),
    verificationUriComplete:
      typeof body.verification_uri_complete === "string" ? body.verification_uri_complete : undefined,
    expiresInSeconds: Number(body.expires_in ?? 900),
    intervalSeconds: Number(body.interval ?? 5),
  };
}

export type DevicePollResult =
  | { status: "connected"; tokens: OAuthTokens }
  | { status: "pending"; intervalSeconds?: number }
  | { status: "error"; error: string };

// One poll attempt — routes/mcp.ts's /device/poll is called repeatedly by the frontend at the
// interval GitHub returned, rather than this function sleeping/looping itself.
export async function pollForToken(deviceCode: string): Promise<DevicePollResult> {
  const clientId = await resolveGithubClientId();
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      client_id: clientId,
      device_code: deviceCode,
      grant_type: "urn:ietf:params:oauth:grant-type:device_code",
    }),
  });
  const body = (await res.json()) as Record<string, unknown>;
  if (typeof body.access_token === "string") {
    return {
      status: "connected",
      tokens: {
        access_token: body.access_token,
        token_type: typeof body.token_type === "string" ? body.token_type : "bearer",
        scope: typeof body.scope === "string" ? body.scope : undefined,
        refresh_token: typeof body.refresh_token === "string" ? body.refresh_token : undefined,
        expires_in: typeof body.expires_in === "number" ? body.expires_in : undefined,
      },
    };
  }
  const error = typeof body.error === "string" ? body.error : "unknown_error";
  if (error === "authorization_pending") return { status: "pending" };
  if (error === "slow_down") return { status: "pending", intervalSeconds: Number(body.interval ?? 10) };
  return { status: "error", error: typeof body.error_description === "string" ? body.error_description : error };
}
