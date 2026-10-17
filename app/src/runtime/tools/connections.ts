// Each tool of a connected service is a tool named mcp__<service>__<tool>; a large service's tools are found with tool_search.
import { createHash } from "node:crypto";
import { z } from "zod";
import { DEFER_TOOLS_ABOVE } from "@cortex/shared";
import { callServerTool, getMcpServer, listAllServerTools, pruneOrphanedToolOverrides, resolvePolicy, serviceLabel, type McpServerEntry } from "../../mcp/registry.ts";
import type { McpToolInfo } from "../../mcp/client.ts";
import type { ToolSpec } from "../toolSpec.ts";

function textOf(content: unknown): string {
  if (!Array.isArray(content)) return JSON.stringify(content);
  return content.map((c: { type?: string; text?: string }) => (c.type === "text" ? (c.text ?? "") : `[${c.type ?? "content"} omitted]`)).join("\n");
}

const MAX_NAME = 64; // the shortest limit among the model APIs
const word = (s: string) => s.toLowerCase().replace(/[^a-z0-9_]/g, "_");

/** The name a service is known by in tool names: its id, limited to characters every model API accepts. */
export const serviceToolName = (id: string) => word(id).slice(0, 32);

/** The tool's name for the model; a long one keeps a hash of the whole name so two with the same start differ. */
export function connectionToolName(serverId: string, toolName: string): string {
  const name = `mcp__${serviceToolName(serverId)}__${word(toolName)}`;
  if (name.length <= MAX_NAME) return name;
  return `${name.slice(0, MAX_NAME - 9)}_${createHash("sha256").update(`${serverId}\n${toolName}`).digest("hex").slice(0, 8)}`;
}

/** Why a service id cannot be used, or null. `others` are the other services' ids. */
export function serviceNameConflict(id: string, others: string[]): string | null {
  const name = serviceToolName(id);
  if (!/[a-z0-9]/.test(name)) return "The name needs letters or numbers.";
  if (others.some((o) => o !== id && serviceToolName(o) === name)) return `Another connection already uses the name "${name}".`;
  return null;
}

/** How a service's tools are offered: its own setting ("always" found with tool_search, or all up front), else only to small models when it has many. */
export function deferral(server: Pick<McpServerEntry, "deferTools">, toolCount: number): "always" | "small" | false {
  if (server.deferTools !== undefined) return server.deferTools ? "always" : false;
  return toolCount > DEFER_TOOLS_ABOVE ? "small" : false;
}

// The model's arguments go to the service as given; the service's own schema, shown to the model, describes them.
const passThrough = z.record(z.string(), z.unknown());

function toolSpec(server: McpServerEntry, tool: McpToolInfo, deferred: ReturnType<typeof deferral>): ToolSpec<typeof passThrough> {
  const serverId = server.id;
  return {
    name: connectionToolName(serverId, tool.name),
    description: tool.description || tool.name,
    schema: passThrough,
    parameters: (tool.inputSchema as Record<string, unknown> | undefined) ?? { type: "object" },
    ...(deferred ? { deferred: true as const, group: serviceLabel(server), ...(deferred === "small" ? { deferForSmall: true as const } : {}) } : {}),
    async gate(a) {
      const current = await getMcpServer(serverId);
      const policy = current ? resolvePolicy(current, tool) : "deny";
      if (policy === "deny") return null; // run refuses it
      return { kind: policy === "allow" ? "connection-read" : "connection-write", summary: `${serverId}.${tool.name}`, args: a };
    },
    run: async (a, ctx) => {
      const current = await getMcpServer(serverId);
      if (!current?.enabled) return { text: `"${serverId}" is turned off in Connections.`, isError: true };
      if (resolvePolicy(current, tool) === "deny") return { text: `${tool.name} of "${serverId}" is turned off in Connections.`, isError: true };
      const cap = ctx.profile.toolResultChars;
      const text = textOf(await callServerTool(serverId, tool.name, a));
      return { text: text.length > cap ? `${text.slice(0, cap)}\n[... ${text.length - cap} more characters omitted]` : text };
    },
  };
}

/** Every usable tool of the enabled services. A service that cannot be reached has none for now; its settings are kept. */
export async function connectionTools(): Promise<ToolSpec[]> {
  const seen = new Set<string>();
  const specs: ToolSpec[] = [];
  const all = (await listAllServerTools()).sort((a, b) => a.server.id.localeCompare(b.server.id));
  for (const { server, tools, error } of all) {
    if (error) continue; // Connections shows why
    // Only a successful listing says a tool is gone from the service.
    await pruneOrphanedToolOverrides(server.id, tools.map((t) => t.name));
    const deferred = deferral(server, tools.length);
    for (const tool of [...tools].sort((a, b) => a.name.localeCompare(b.name))) {
      if (resolvePolicy(server, tool) === "deny") continue;
      const spec = toolSpec(server, tool, deferred);
      if (seen.has(spec.name)) console.error(`[connections] "${server.id}" tool "${tool.name}" has no tool: its name is taken`);
      else {
        seen.add(spec.name);
        specs.push(spec as ToolSpec);
      }
    }
  }
  return specs;
}
