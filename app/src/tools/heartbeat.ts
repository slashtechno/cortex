// Lets the agent enable or disable its own periodic wakeups for this session. Trust is "sandboxed",
// so the call is never gated or classified.
import { z } from "zod";
import type { ToolDef } from "../run/toolDef.ts";
import { currentSessionId } from "../run/context.ts";
import { setHeartbeat } from "../db/heartbeat.ts";

const setHeartbeatSchema = z.object({
  enabled: z.boolean(),
  intervalMinutes: z.number().min(1).optional(),
});

export const setHeartbeatTool: ToolDef = {
  name: "set_heartbeat",
  description:
    "Enable or disable a recurring autonomous wakeup for THIS session: on the given interval, you get a " +
    '"continue" turn in this same conversation with full memory of what you were doing — useful for ' +
    "ongoing monitoring or multi-step work that should keep progressing without a new user message. " +
    "Args: enabled (boolean), intervalMinutes (number, optional, default keeps the current interval or 30).",
  inputSchema: setHeartbeatSchema,
  trust: "sandboxed",
  execute: async (args: unknown) => {
    const { enabled, intervalMinutes } = setHeartbeatSchema.parse(args);
    const session = setHeartbeat(currentSessionId(), { enabled, intervalMinutes });
    return { heartbeatEnabled: session.heartbeatEnabled, intervalMinutes: session.heartbeatIntervalMinutes };
  },
};
