import { choicesOf } from "../boxes/store.ts";
import { connectionTools } from "../connections/tools.ts";
import { memoryTools } from "../memories/tools.ts";
import { scheduleTools } from "../schedules/tools.ts";
import type { Session } from "../sessions/store.ts";
import { sessionTools } from "../sessions/tools.ts";
import type { Tool } from "./tool.ts";
import { withdrawRequest } from "./withdraw.ts";

/** Everything a session's agent can use of Cortex. */
export const toolsFor = ({ user_id, box }: Session): Tool[] => [
  ...scheduleTools,
  ...(choicesOf(user_id, box).memories ? memoryTools : []),
  ...sessionTools,
  withdrawRequest,
  ...connectionTools(user_id, box),
];
