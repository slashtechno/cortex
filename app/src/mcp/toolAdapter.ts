import { jsonSchema } from "ai";
import type { ToolDef } from "../run/loop.ts";
import { type McpToolInfo, callMcpTool } from "./client.ts";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";

// Adapts an MCP server's tools into the same ToolDef shape built-in and skill tools use.
// `capability` defaults to null (safe) since MCP servers don't carry cortex's
// capability-bucket concept themselves.
export function mcpToolsToToolDefs(
  client: Client,
  tools: McpToolInfo[],
  opts: { capability?: string | null } = {}
): ToolDef[] {
  return tools.map((t) => ({
    name: t.name,
    description: t.description,
    inputSchema: jsonSchema(t.inputSchema as Record<string, unknown>),
    capability: opts.capability ?? null,
    execute: (args: unknown) => callMcpTool(client, t.name, args),
  }));
}
