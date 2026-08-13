// Core primitive per the plan: connect to an MCP server, list its tools,
// call a tool. This is ALL that's core — the actual Notion/Calendar/Gmail
// wiring are skills built on top of this, not core code (minimal-built-in-
// surface principle).
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

export interface McpServerConfig {
  url: string;
  headers?: Record<string, string>;
}

export interface McpToolInfo {
  name: string;
  description: string;
  inputSchema: unknown; // JSON Schema, as MCP servers declare it
}

export async function connectMcpServer(config: McpServerConfig): Promise<Client> {
  const transport = new StreamableHTTPClientTransport(new URL(config.url), {
    requestInit: config.headers ? { headers: config.headers } : undefined,
  });
  const client = new Client({ name: "cortex", version: "0.0.0" });
  await client.connect(transport);
  return client;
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
