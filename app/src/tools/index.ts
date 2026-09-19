// Single place that assembles every tool the agent can see for a run — built-in,
// skill-authored, and MCP — so routes/chat.ts, the scheduler, and heartbeat share one list.
import type { ToolDef } from "../run/loop.ts";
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

export interface AssembledTools {
  tools: ToolDef[];
  mcpErrors: { serverId: string; error: string }[];
}

export async function assembleTools(): Promise<AssembledTools> {
  const [skillResults, mcpResults] = await Promise.all([
    loadAllApprovedSkills().catch(() => [] as Awaited<ReturnType<typeof loadAllApprovedSkills>>),
    loadAllMcpTools().catch(() => [] as Awaited<ReturnType<typeof loadAllMcpTools>>),
  ]);
  const skillTools = skillResults.flatMap((r) => r.tools);
  const mcpTools = mcpResults.flatMap((r) => r.tools);
  const mcpErrors = mcpResults.filter((r) => r.error).map((r) => ({ serverId: r.serverId, error: r.error! }));
  return { tools: [...builtinTools(), ...skillTools, ...mcpTools], mcpErrors };
}

// Every route that needs a tool list to resume/decide a run (chat's message/approval routes,
// the scheduler's batch-approval route) wants the same "assemble, or empty on failure" shape —
// a broken skill/MCP server must never block deciding a pending approval.
export async function currentTools(): Promise<ToolDef[]> {
  try {
    return (await assembleTools()).tools;
  } catch {
    return [];
  }
}

export interface ToolDescription {
  name: string;
  description: string;
  safe: boolean;
  source: "builtin" | "skill" | "mcp";
  // Which skill (by name) or MCP server (by id) this tool came from — absent for builtins.
  sourceDetail?: string;
}

// For the Tools page — same assembly as assembleTools(), labeled with each tool's source.
export async function describeAllTools(): Promise<ToolDescription[]> {
  const out: ToolDescription[] = [];
  for (const t of builtinTools()) {
    out.push({ name: t.name, description: t.description, safe: t.trust === "sandboxed", source: "builtin" });
  }
  for (const r of await loadAllApprovedSkills().catch(() => [] as Awaited<ReturnType<typeof loadAllApprovedSkills>>)) {
    for (const t of r.tools) {
      out.push({
        name: t.name,
        description: t.description,
        safe: t.trust === "sandboxed",
        source: "skill",
        sourceDetail: r.name,
      });
    }
  }
  for (const r of await loadAllMcpTools().catch(() => [] as Awaited<ReturnType<typeof loadAllMcpTools>>)) {
    for (const t of r.tools) {
      out.push({
        name: t.name,
        description: t.description,
        safe: t.trust === "sandboxed",
        source: "mcp",
        sourceDetail: r.serverId,
      });
    }
  }
  return out;
}
