// The one place that assembles every tool a run sees (built-in, skill and MCP), shared by chat, the scheduler and heartbeat.
import { toolSchemaChars, type ToolDef } from "../run/toolDef.ts";
import { workspaceTools } from "./workspace.ts";
import { proposeSkillTool, readSkillGuideTool, readSkillFilesTool } from "./proposeSkill.ts";
import { readSkillNotesTool } from "./skillNotes.ts";
import { browserTools } from "./browser.ts";
import { processTools } from "./processes.ts";
import { scheduleTaskTools } from "./scheduleTask.ts";
import { setHeartbeatTool } from "./heartbeat.ts";
import { sessionFilesTools } from "./sessionFiles.ts";
import { artifactTools } from "./artifacts.ts";
import { crossSessionTools } from "./crossSession.ts";
import { loadConfig } from "../config/load.ts";
import { mathTools } from "./math.ts";
import { listExecEnvTool } from "./execEnv.ts";
import { httpRequestTool } from "./httpRequest.ts";
import { updateMemoryTool } from "./memory.ts";
import { loadAllApprovedSkills } from "../skills/registry.ts";
import { loadAllMcpTools } from "../mcp/registry.ts";

export function builtinTools(): ToolDef[] {
  return [
    ...workspaceTools,
    proposeSkillTool,
    readSkillGuideTool,
    readSkillFilesTool,
    readSkillNotesTool,
    ...browserTools,
    ...processTools,
    ...scheduleTaskTools,
    setHeartbeatTool,
    ...sessionFilesTools,
    ...artifactTools,
    ...crossSessionTools,
    ...mathTools,
    listExecEnvTool,
    httpRequestTool,
    updateMemoryTool,
  ];
}

// Built-ins minus the cross-session tools when [sessions].cross_session is off; read per run, so a change applies on the next one.
async function enabledBuiltins(): Promise<ToolDef[]> {
  const off = (await loadConfig()).sessions?.cross_session === false;
  const crossSession = new Set(crossSessionTools.map((t) => t.name));
  return off ? builtinTools().filter((t) => !crossSession.has(t.name)) : builtinTools();
}

export interface AssembledTools {
  tools: ToolDef[];
  mcpErrors: { serverId: string; error: string }[];
}

// A broken skill or MCP loader must not stop the run, so failures are logged and the list comes back empty.
async function safeLoad<T>(load: () => Promise<T[]>, label: string): Promise<T[]> {
  try {
    return await load();
  } catch (err) {
    console.error(`Failed to load ${label} tools:`, err);
    return [];
  }
}

export async function assembleTools(): Promise<AssembledTools> {
  const [builtins, skillResults, mcpResults] = await Promise.all([
    enabledBuiltins(),
    safeLoad(loadAllApprovedSkills, "skill"),
    safeLoad(loadAllMcpTools, "MCP"),
  ]);
  const skillTools = skillResults.flatMap((r) => r.tools);
  const mcpTools = mcpResults.flatMap((r) => r.tools);
  const mcpErrors = mcpResults.filter((r) => r.error).map((r) => ({ serverId: r.serverId, error: r.error! }));
  return { tools: [...builtins, ...skillTools, ...mcpTools], mcpErrors };
}

// The tool list for resuming a run or deciding an approval; loader failures never block those.
export async function currentTools(): Promise<ToolDef[]> {
  return (await assembleTools()).tools;
}

export interface ToolDescription {
  name: string;
  description: string;
  safe: boolean;
  source: "builtin" | "skill" | "mcp";
  // The skill name or MCP server id the tool came from; absent for builtins.
  sourceDetail?: string;
  // Size of the tool's JSON Schema, for the context-size estimate.
  schemaChars: number;
}

function describe(tools: ToolDef[], source: ToolDescription["source"], sourceDetail?: string): ToolDescription[] {
  return tools.map((t) => ({
    name: t.name,
    description: t.description,
    safe: t.trust === "sandboxed",
    source,
    schemaChars: toolSchemaChars(t.inputSchema),
    ...(sourceDetail !== undefined ? { sourceDetail } : {}),
  }));
}

// For the Tools page: every assembled tool, labeled with its source.
export async function describeAllTools(): Promise<ToolDescription[]> {
  const [builtins, skillResults, mcpResults] = await Promise.all([
    enabledBuiltins(),
    safeLoad(loadAllApprovedSkills, "skill"),
    safeLoad(loadAllMcpTools, "MCP"),
  ]);
  return [
    ...describe(builtins, "builtin"),
    ...skillResults.flatMap((r) => describe(r.tools, "skill", r.name)),
    ...mcpResults.flatMap((r) => describe(r.tools, "mcp", r.serverId)),
  ];
}
