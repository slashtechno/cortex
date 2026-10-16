// Each connected service is one tool named after it, plus connection_search to find tools across services.
import { z } from "zod";
import { getMcpServer, listAllServerTools, listMcpServers, listServerTools, callServerTool, resolvePolicy, serviceLabel, type McpServerEntry } from "../../mcp/registry.ts";
import type { McpToolInfo } from "../../mcp/client.ts";
import type { ToolSpec } from "../toolSpec.ts";

function textOf(content: unknown): string {
  if (!Array.isArray(content)) return JSON.stringify(content);
  return content.map((c: { type?: string; text?: string }) => (c.type === "text" ? (c.text ?? "") : `[${c.type ?? "content"} omitted]`)).join("\n");
}

const searchSchema = z.object({
  query: z.string().optional().describe("Words to look for in tool names and descriptions. Omit to list the connected services."),
  server: z.string().optional().describe("Limit the search to one connected service."),
});

export const CONNECTION_SEARCH = "connection_search";

const searchTool = (reserved: string[]): ToolSpec<typeof searchSchema> => ({
  name: CONNECTION_SEARCH,
  description:
    "Find tools of the connected services (for example Notion, Gmail, GitHub). Returns each tool's service, name, description and input schema. " +
    "Call a tool through the tool named after its service.",
  schema: searchSchema,
  replay: "safe",
  run: async (a, ctx) => {
    const served = new Set((await servedServers(reserved)).map((s) => s.id));
    const all = (await listAllServerTools()).filter((s) => served.has(s.server.id) && (!a.server || serviceToolName(s.server.id) === serviceToolName(a.server)));
    if (!a.query) {
      const lines = all.map((s) => `${serviceToolName(s.server.id)}: ${s.error ? `unreachable (${s.error})` : `${s.tools.length} tools`}${s.server.description ? ` - ${s.server.description}` : ""}`);
      return { text: lines.length ? lines.join("\n") : "No services are connected." };
    }
    const words = a.query.toLowerCase().split(/\s+/).filter(Boolean);
    const hits = all
      .flatMap((s) => s.tools.map((tool) => ({ server: s.server, tool })))
      .map((h) => ({ ...h, score: words.filter((w) => `${h.tool.name} ${h.tool.description}`.toLowerCase().includes(w)).length }))
      .filter((h) => h.score > 0 && resolvePolicy(h.server, h.tool) !== "deny")
      .sort((x, y) => y.score - x.score)
      .slice(0, ctx.profile.searchResults);
    if (!hits.length) return { text: "No matching tools." };
    return {
      text: hits
        .map((h) => `${serviceToolName(h.server.id)}.${h.tool.name}${h.tool.readOnly ? " (read-only)" : ""}\n${h.tool.description.slice(0, 300)}\nInput schema: ${JSON.stringify(h.tool.inputSchema)}`)
        .join("\n\n"),
    };
  },
});

/** The tool name a service is reached by: its id, limited to characters every model API accepts. */
export const serviceToolName = (id: string) => id.toLowerCase().replace(/[^a-z0-9_]/g, "_").slice(0, 64);

/** Why a service id cannot become a tool, or null. `others` are the other services' ids. */
export function serviceToolConflict(id: string, others: string[], reserved: string[]): string | null {
  const name = serviceToolName(id);
  if (!/[a-z0-9]/.test(name)) return "The name needs letters or numbers.";
  if (reserved.includes(name)) return `"${name}" is already the name of another tool.`;
  if (others.some((o) => o !== id && serviceToolName(o) === name)) return `Another connection already uses the name "${name}".`;
  return null;
}

const serviceSchema = z
  .object({
    tool: z.string().optional().describe("The tool to call. Omit to list this service's tools."),
    args: z.record(z.string(), z.unknown()).optional().describe("The tool's arguments."),
  })
  .loose();

const firstLine = (s: string) => (s.split("\n")[0] ?? "").slice(0, 120);

function signature(tool: McpToolInfo): string {
  const schema = tool.inputSchema as { properties?: Record<string, unknown>; required?: string[] } | undefined;
  const required = new Set(schema?.required ?? []);
  const params = Object.keys(schema?.properties ?? {}).map((k) => (required.has(k) ? k : `${k}?`));
  return `- ${tool.name}(${params.join(", ")}): ${firstLine(tool.description)}`;
}

const callForm = (name: string) => `${name}({"tool":"<tool>","args":{...}})`;

/** The model-visible tools of a service the policy has not turned off. */
const usable = async (server: McpServerEntry) => (await listServerTools(server)).filter((t) => resolvePolicy(server, t) !== "deny");

function serviceTool(server: McpServerEntry): ToolSpec<typeof serviceSchema> {
  const name = serviceToolName(server.id);
  return {
    name,
    description: `${serviceLabel(server)}. Call ${callForm(name)}; omit tool to list its tools.`,
    schema: serviceSchema,
    async gate(a) {
      const current = await getMcpServer(server.id);
      const tool = current && a.tool ? (await listServerTools(current).catch(() => [])).find((t) => t.name === a.tool) : undefined;
      if (!current || !tool) return null; // run explains what is missing
      const policy = resolvePolicy(current, tool);
      if (policy === "deny") return null; // run refuses it
      return { kind: policy === "allow" ? "connection-read" : "connection-write", summary: `${server.id}.${a.tool}`, args: { server: server.id, tool: a.tool, args: a.args } };
    },
    run: async (a, ctx) => {
      const current = await getMcpServer(server.id);
      if (!current || !current.enabled) return { text: `"${server.id}" is turned off in Connections.`, isError: true };
      const tools = await usable(current);
      const tool = tools.find((t) => t.name === a.tool);
      if (!tool) {
        const lead = a.tool ? `"${server.id}" has no tool named "${a.tool}".` : `Name the tool to call.`;
        return { text: `${lead} Its tools:\n${tools.map(signature).join("\n") || "none"}\nCall: ${callForm(name)}`, isError: true };
      }
      const cap = ctx.profile.toolResultChars;
      const text = textOf(await callServerTool(server.id, tool.name, a.args ?? {}));
      return { text: text.length > cap ? `${text.slice(0, cap)}\n[... ${text.length - cap} more characters omitted]` : text };
    },
  };
}

/** The enabled services that get a tool. One whose name collides with a built-in tool or another service is left out and logged. */
async function servedServers(reserved: string[]): Promise<McpServerEntry[]> {
  const taken = [...reserved];
  const served: McpServerEntry[] = [];
  for (const s of (await listMcpServers()).filter((s) => s.enabled && s.url)) {
    const conflict = serviceToolConflict(s.id, served.map((o) => o.id), taken);
    if (conflict) console.error(`[connections] "${s.id}" has no tool: ${conflict}`);
    else {
      taken.push(serviceToolName(s.id));
      served.push(s);
    }
  }
  return served;
}

export async function connectionTools(reserved: string[]): Promise<ToolSpec[]> {
  return [searchTool(reserved), ...(await servedServers(reserved)).map((s) => serviceTool(s) as ToolSpec)];
}
