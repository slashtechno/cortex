import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { connectMcpServer } from "./client.ts";
import { CortexOAuthClientProvider, getStoredAccessToken } from "./oauth.ts";
import { getVaultSecret } from "../vault/vault.ts";
import type { McpServerEntry } from "./servers.ts";
import { assertSafeMcpUrl } from "./urlSafety.ts";

// Throws when two secrets resolve to the same header, which would otherwise surface as a bare 401.
export async function resolveHeaders(
  secretNames: string[],
  secretHeaders?: Record<string, string>
): Promise<Record<string, string>> {
  const headers: Record<string, string> = {};
  const sourceByHeader: Record<string, string> = {};
  for (const name of secretNames) {
    const value = await getVaultSecret(name);
    if (!value) continue;
    const headerName = secretHeaders?.[name] ?? "Authorization";
    const existingSource = sourceByHeader[headerName];
    if (existingSource) {
      throw new Error(
        `MCP secrets "${existingSource}" and "${name}" both resolve to the "${headerName}" header — give one of them a different header override.`
      );
    }
    sourceByHeader[headerName] = name;
    headers[headerName] = headerName === "Authorization" ? `Bearer ${value}` : value;
  }
  return headers;
}

async function headersFor(entry: McpServerEntry): Promise<Record<string, string> | undefined> {
  const headers = await resolveHeaders(entry.secrets, entry.secretHeaders);
  return Object.keys(headers).length ? headers : undefined;
}

// The one place that opens a connection for each authMode. The caller closes the client; prefer
// withMcpClient.
export async function connectToMcpServer(entry: McpServerEntry): Promise<Client> {
  await assertSafeMcpUrl(entry.url);
  if (entry.authMode === "oauth") {
    // Not interactive: a background load may refresh a connected server but never starts a new flow.
    return connectMcpServer({ url: entry.url, authProvider: new CortexOAuthClientProvider(entry.id, false) });
  }
  if (entry.authMode === "github-device") {
    // A plain bearer token; GitHub's authorization server does not support dynamic client registration.
    const token = await getStoredAccessToken(entry.id);
    if (!token) {
      throw new Error(`MCP server "${entry.id}" is not connected — connect it via device flow from the MCP page.`);
    }
    return connectMcpServer({ url: entry.url, headers: { Authorization: `Bearer ${token}` } });
  }
  return connectMcpServer({ url: entry.url, headers: await headersFor(entry) });
}

// Runs `fn` with a fresh client and closes it afterwards, even if `fn` throws.
export async function withMcpClient<T>(server: McpServerEntry, fn: (client: Client) => Promise<T>): Promise<T> {
  const client = await connectToMcpServer(server);
  try {
    return await fn(client);
  } finally {
    await client.close().catch(() => {});
  }
}
