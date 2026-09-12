// The outlive-the-turn primitive, exposed to the agent. Naming/TTL/reverse-proxying a
// spawned process stay out of scope (ARCHITECTURE.md) — this is only spawn, list, kill.
import { z } from "zod";
import type { ToolDef } from "../run/loop.ts";
import { currentSessionId } from "../run/context.ts";
import { spawnInExec, killInExec } from "../execRpc/client.ts";
import { recordProcess, listProcesses, markProcessEnded } from "../db/processes.ts";
import { appendEvent } from "../db/events.ts";
import { resolveExecEnv } from "../vault/execEnv.ts";

const spawnSchema = z.object({ command: z.string() });
const killSchema = z.object({ id: z.string() });

export const processTools: ToolDef[] = [
  {
    name: "spawn_process",
    description:
      "Start a shell command that keeps running after this turn ends (e.g. a dev server). " +
      "Returns immediately with an id/pid — use list_processes to check on it, kill_process to stop it. " +
      "Args: command (string).",
    inputSchema: spawnSchema,
    trust: "sandboxed",
    execute: async (args: unknown) => {
      const { command } = spawnSchema.parse(args);
      const sessionId = currentSessionId();
      const handle = await spawnInExec(sessionId, ["/bin/sh", "-c", command], {
        cwd: "/workspace",
        env: await resolveExecEnv(),
      });
      recordProcess(sessionId, handle.id, handle.pid, command);
      appendEvent(sessionId, { type: "process.spawned", processId: handle.id, pid: handle.pid, command });
      return { id: handle.id, pid: handle.pid, status: "started" };
    },
  },
  {
    name: "list_processes",
    description: "List processes spawned by this session via spawn_process, running or ended.",
    inputSchema: z.object({}),
    trust: "sandboxed",
    execute: async () => ({ processes: listProcesses(currentSessionId()) }),
  },
  {
    name: "kill_process",
    description: "Kill a process previously started with spawn_process. Args: id (string, from spawn_process's result).",
    inputSchema: killSchema,
    trust: "sandboxed",
    execute: async (args: unknown) => {
      const { id } = killSchema.parse(args);
      const killed = await killInExec(currentSessionId(), id);
      if (killed) markProcessEnded(id);
      return { killed };
    },
  },
];
