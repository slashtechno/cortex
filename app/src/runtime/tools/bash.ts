// The shell tool. A command that needs a vault secret lists it by name; only those names reach that command's environment.
import { z } from "zod";
import type { ToolSpec } from "../toolSpec.ts";

const schema = z.object({
  command: z.string().describe("Bash command to execute"),
  timeout: z.number().positive().optional().describe("Seconds before the command is stopped. Without it a command runs until it exits, so run servers in the background with output redirected (cmd > log 2>&1 &)"),
  secrets: z
    .array(z.string())
    .optional()
    .describe("Names of vault shell secrets this command needs, e.g. [\"GITHUB_TOKEN\"]. Each is set as an environment variable of this command only."),
});

export const bashTool: ToolSpec<typeof schema> = {
  name: "bash",
  description:
    "Execute a bash command in the current working directory (this chat's folder). Returns combined stdout and stderr, " +
    "the last 2000 lines or 50KB. The network is open. " +
    "To use a vault secret such as a token, name it in `secrets`.",
  schema,
  keep: "tail",
  gate: (a) => ({ kind: "shell", summary: a.command, args: a, secrets: a.secrets }),
  run: async (a, ctx) => {
    const names = [...new Set(a.secrets ?? [])];
    const env = names.length ? await ctx.secrets.resolveShell(names) : undefined;
    for (const name of names) ctx.secrets.recordUse({ name, sessionId: ctx.sessionId, tool: "bash", callId: ctx.callId });
    try {
      const r = await ctx.box.exec(a.command, { cwd: ctx.cwd, env, timeoutSec: a.timeout, signal: ctx.signal, onOutput: ctx.output });
      if (r.exitCode !== 0) throw new Error(`Command exited with code ${r.exitCode}`);
    } catch (e) {
      if (e instanceof Error && "code" in e && (e as { code: string }).code === "timeout") throw new Error(`Command timed out after ${a.timeout} seconds`);
      throw e;
    }
    return {};
  },
};
