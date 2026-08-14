// Single place that assembles every tool the agent can see for a run:
// built-in (workspace, propose_skill), skill-authored (approved), and MCP
// (configured servers). routes/chat.ts, the scheduler, and heartbeat all
// pull from here so there's one tool list, not three.
import type { ToolDef } from "../run/loop.ts";
import { workspaceTools } from "./workspace.ts";
import { proposeSkillTool } from "./proposeSkill.ts";
import { browserTools } from "./browser.ts";
import { processTools } from "./processes.ts";
import { scheduleTaskTool } from "./scheduleTask.ts";
import { setHeartbeatTool } from "./heartbeat.ts";
import { sessionFilesTools } from "./sessionFiles.ts";
import { artifactTools } from "./artifacts.ts";
import { crossSessionTools } from "./crossSession.ts";
import { loadAllApprovedSkills } from "../skills/registry.ts";
import { loadAllMcpTools } from "../mcp/registry.ts";

export function builtinTools(): ToolDef[] {
  return [
    ...workspaceTools,
    proposeSkillTool,
    ...browserTools,
    ...processTools,
    scheduleTaskTool,
    setHeartbeatTool,
    ...sessionFilesTools,
    ...artifactTools,
    ...crossSessionTools,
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

// CHECKLIST.md section E: "a tool with a non-null capability is not even
// present in the model's tool list" in basic mode — not just refused when
// called. permissions/modes.ts's checkPermission denies basic-mode calls to
// gated tools as a safety net assuming this filtering already happened
// upstream; this is that upstream filter.
export function filterToolsForMode(tools: ToolDef[], mode: "basic" | "ask" | "dangerous"): ToolDef[] {
  return mode === "basic" ? tools.filter((t) => t.capability === null) : tools;
}

export interface ToolDescription {
  name: string;
  description: string;
  safe: boolean;
  source: "builtin" | "skill" | "mcp";
}

// For the Tools page — the same assembly as assembleTools() above, labeled
// with where each tool came from, since a ToolDef alone doesn't carry that.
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
