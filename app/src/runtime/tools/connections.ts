// Two tools stand for every connected service, so the model's tool list stays small however many services are connected.
import { z } from "zod";
import { getMcpServer, listAllServerTools, listServerTools, callServerTool, resolvePolicy } from "../../mcp/registry.ts";
import type { ToolSpec } from "../toolSpec.ts";

const RESULT_CAP = 20_000;
const SEARCH_LIMIT = 12;

function textOf(content: unknown): string {
  if (!Array.isArray(content)) return JSON.stringify(content);
  return content.map((c: { type?: string; text?: string }) => (c.type === "text" ? (c.text ?? "") : `[${c.type ?? "content"} omitted]`)).join("\n");
}

const searchSchema = z.object({
  query: z.string().optional().describe("Words to look for in tool names and descriptions. Omit to list the connected services."),
  server: z.string().optional().describe("Limit the search to one connected service."),
});

export const connectionSearchTool: ToolSpec<typeof searchSchema> = {
  name: "connection_search",
  description:
    "Find tools of the connected services (for example Notion, Gmail, GitHub). Returns each tool's service, name, description and input schema. " +
    "Call a tool with connection_call.",
  schema: searchSchema,
  replay: "safe",
  run: async (a) => {
    const all = (await listAllServerTools()).filter((s) => !a.server || s.server.id === a.server);
    if (!a.query) {
      const lines = all.map((s) => `${s.server.id}: ${s.error ? `unreachable (${s.error})` : `${s.tools.length} tools`}${s.server.description ? ` - ${s.server.description}` : ""}`);
      return { text: lines.length ? lines.join("\n") : "No services are connected." };
    }
    const words = a.query.toLowerCase().split(/\s+/).filter(Boolean);
    const hits = all
      .flatMap((s) => s.tools.map((tool) => ({ server: s.server, tool })))
      .map((h) => ({ ...h, score: words.filter((w) => `${h.tool.name} ${h.tool.description}`.toLowerCase().includes(w)).length }))
      .filter((h) => h.score > 0 && resolvePolicy(h.server, h.tool) !== "deny")
      .sort((x, y) => y.score - x.score)
      .slice(0, SEARCH_LIMIT);
    if (!hits.length) return { text: "No matching tools." };
    return {
      text: hits
        .map((h) => `${h.server.id}.${h.tool.name}${h.tool.readOnly ? " (read-only)" : ""}\n${h.tool.description.slice(0, 300)}\nInput schema: ${JSON.stringify(h.tool.inputSchema)}`)
        .join("\n\n"),
    };
  },
};

const callSchema = z.object({
  server: z.string().describe("The connected service, as returned by connection_search."),
  tool: z.string().describe("The tool's name."),
  args: z.record(z.string(), z.unknown()).optional().describe("Arguments matching the tool's input schema."),
});

export const connectionCallTool: ToolSpec<typeof callSchema> = {
  name: "connection_call",
  description: "Call a tool of a connected service, using its input schema from connection_search.",
  schema: callSchema,
  invalidHint: "Pass server and tool as returned by connection_search, and put the tool's own arguments inside args. Call connection_search first if you do not know them.",
  async gate(a) {
    const server = await getMcpServer(a.server);
    const tool = server && (await listServerTools(server).catch(() => [])).find((t) => t.name === a.tool);
    if (!server || !tool) return null; // run reports the missing tool
    const policy = resolvePolicy(server, tool);
    if (policy === "deny") return null; // run refuses it
    return { kind: policy === "auto" ? "connection-read" : "connection-write", summary: `${a.server}.${a.tool}`, args: a };
  },
  run: async (a) => {
    const server = await getMcpServer(a.server);
    if (!server || !server.enabled) return { text: `No connection named "${a.server}" is turned on. Use connection_search to see the connected services.`, isError: true };
    const tool = (await listServerTools(server)).find((t) => t.name === a.tool);
    if (!tool) return { text: `"${a.server}" has no tool named "${a.tool}". Use connection_search to find the right one.`, isError: true };
    if (resolvePolicy(server, tool) === "deny") return { text: `"${a.server}.${a.tool}" is turned off in Connections.`, isError: true };
    const text = textOf(await callServerTool(a.server, a.tool, a.args ?? {}));
    return { text: text.length > RESULT_CAP ? `${text.slice(0, RESULT_CAP)}\n[... ${text.length - RESULT_CAP} more characters omitted]` : text };
  },
};
