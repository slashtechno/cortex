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
  ];
}

export interface AssembledTools {
  tools: ToolDef[];
  mcpErrors: { serverId: string; error: string }[];
}

export async function assembleTools(): Promise<AssembledTools> {
  const [skillTools, mcpResults] = await Promise.all([
    loadAllApprovedSkills().catch(() => [] as ToolDef[]),
    loadAllMcpTools().catch(() => [] as Awaited<ReturnType<typeof loadAllMcpTools>>),
  ]);
  const mcpTools = mcpResults.flatMap((r) => r.tools);
  const mcpErrors = mcpResults.filter((r) => r.error).map((r) => ({ serverId: r.serverId, error: r.error! }));
  return { tools: [...builtinTools(), ...skillTools, ...mcpTools], mcpErrors };
}

// In basic mode a gated tool must be absent from the model's tool list, not just refused when
// called — checkPermission's basic-mode denial is a safety net assuming this ran first.
export function filterToolsForMode(tools: ToolDef[], mode: "basic" | "ask" | "dangerous"): ToolDef[] {
  return mode === "basic" ? tools.filter((t) => t.capability === null) : tools;
}

export interface ToolDescription {
  name: string;
  description: string;
  safe: boolean;
  source: "builtin" | "skill" | "mcp";
}

// For the Tools page — same assembly as assembleTools(), labeled with each tool's source.
export async function describeAllTools(): Promise<ToolDescription[]> {
  const out: ToolDescription[] = [];
  for (const t of builtinTools()) {
    out.push({ name: t.name, description: t.description, safe: t.capability === null, source: "builtin" });
  }
  for (const t of await loadAllApprovedSkills().catch(() => [] as ToolDef[])) {
    out.push({ name: t.name, description: t.description, safe: t.capability === null, source: "skill" });
  }
  for (const r of await loadAllMcpTools().catch(() => [] as Awaited<ReturnType<typeof loadAllMcpTools>>)) {
    for (const t of r.tools) {
      out.push({ name: t.name, description: t.description, safe: t.capability === null, source: "mcp" });
    }
  }
  return out;
}
