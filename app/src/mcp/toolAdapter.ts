import { jsonSchema } from "ai";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import type { ToolTrust } from "@cortex/shared";
import type { ToolDef } from "../run/toolDef.ts";
import type { McpToolOverride } from "../config/types.ts";
import { type McpToolInfo, callMcpTool } from "./client.ts";

export type McpToolCaller = (toolName: string, args: unknown) => Promise<unknown>;

// Adapts an MCP server's tools to ToolDefs. `source` is an open client, or a function that makes
// the call (registry.ts connects per call so no client outlives its use). `trust` defaults to
// "egress": an MCP call is an outbound call to a third party.
export function mcpToolsToToolDefs(
  source: Client | McpToolCaller,
  tools: McpToolInfo[],
  opts: { trust?: ToolTrust; namePrefix?: string; perTool?: Record<string, McpToolOverride> } = {}
): ToolDef[] {
  const call: McpToolCaller = typeof source === "function" ? source : (name, args) => callMcpTool(source, name, args);
  return (
    tools
      // perTool is keyed on the server's bare tool name, before the prefix is applied.
      .filter((t) => opts.perTool?.[t.name]?.enabled !== false)
      .map((t) => ({
        name: opts.namePrefix ? `${opts.namePrefix}_${t.name}` : t.name,
        description: t.description,
        inputSchema: jsonSchema(t.inputSchema as Record<string, unknown>),
        trust: opts.perTool?.[t.name]?.trust ?? opts.trust ?? "egress",
        // The server only recognizes its own unprefixed name.
        execute: (args: unknown) => call(t.name, args),
      }))
  );
}
