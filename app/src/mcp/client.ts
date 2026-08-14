// Core primitive: connect to an MCP server, list its tools, call a tool. Notion/Calendar/Gmail
// wiring are skills built on top of this, not core code.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";

export interface McpServerConfig {
  url: string;
  headers?: Record<string, string>;
  // Mutually exclusive with headers — for authMode "oauth" servers (mcp/registry.ts,
  // mcp/oauth.ts), the transport sends the stored access token itself and refreshes on expiry.
  authProvider?: OAuthClientProvider;
}

export interface McpToolInfo {
  name: string;
  description: string;
  inputSchema: unknown; // JSON Schema, as MCP servers declare it
}

export async function connectMcpServer(config: McpServerConfig): Promise<Client> {
  const transport = new StreamableHTTPClientTransport(new URL(config.url), {
    requestInit: config.headers ? { headers: config.headers } : undefined,
    authProvider: config.authProvider,
  });
  const client = new Client({ name: "cortex", version: "0.0.0" });
  await client.connect(transport);
  return client;
}

// Thinner than connectMcpServer's full client.connect(): just exchanges the code for tokens
// and saves them via the provider, without opening an MCP session.
export async function finishMcpOAuth(url: string, authProvider: OAuthClientProvider, authorizationCode: string): Promise<void> {
  const transport = new StreamableHTTPClientTransport(new URL(url), { authProvider });
  await transport.finishAuth(authorizationCode);
}

export async function listMcpTools(client: Client): Promise<McpToolInfo[]> {
  const { tools } = await client.listTools();
  return tools.map((t) => ({
    name: t.name,
    description: t.description ?? "",
    inputSchema: t.inputSchema,
  }));
}

export async function callMcpTool(client: Client, name: string, args: unknown): Promise<unknown> {
  const result = await client.callTool({ name, arguments: args as Record<string, unknown> });
  // MCP tool-level failures are reported via isError:true with the error in
  // content, distinct from a transport-level throw — returning content
  // unconditionally would make the run loop record a failed call as a
  // successful tool.result.
  if (result.isError) {
    throw new Error(
      Array.isArray(result.content)
        ? result.content.map((c: any) => (typeof c?.text === "string" ? c.text : JSON.stringify(c))).join("\n")
        : `MCP tool "${name}" returned an error`
    );
  }
  return result.content;
}
