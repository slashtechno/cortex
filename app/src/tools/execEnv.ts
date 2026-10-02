import { z } from "zod";
import type { ToolDef } from "../run/toolDef.ts";
import { listExecEnvVars } from "../vault/execEnv.ts";

export const listExecEnvTool: ToolDef = {
  name: "list_exec_env",
  description:
    "List the names (never values) of env vars configured for workspace_exec/spawn_process. Use this " +
    "instead of running `env`/`printenv` in the shell — that would print values into this session's log.",
  inputSchema: z.object({}),
  trust: "sandboxed",
  execute: async () => ({ names: await listExecEnvVars() }),
};
