// Lets the agent request its own periodic autonomous wakeups mid-
// conversation, per the user's own framing: "a toggle on a chat that an
// agent can request to enable too." Gated — granting yourself recurring
// unsupervised runs is a real-world effect, same reasoning as
// schedule_task, not something that should be silently always-on.
import { z } from "zod";
import type { ToolDef } from "../run/loop.ts";
import { currentSessionId } from "../run/context.ts";
import { setHeartbeat } from "../db/sessions.ts";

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
  capability: "heartbeat",
  execute: async (args: unknown) => {
    const { enabled, intervalMinutes } = setHeartbeatSchema.parse(args);
    const session = setHeartbeat(currentSessionId(), { enabled, intervalMinutes });
    return { heartbeatEnabled: session.heartbeatEnabled, intervalMinutes: session.heartbeatIntervalMinutes };
  },
};
