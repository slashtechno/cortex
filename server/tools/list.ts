import { connectionTools } from "../connections/tools.ts";
import { scheduleTools } from "../schedules/tools.ts";
import type { Session } from "../sessions/store.ts";
import type { Tool } from "./tool.ts";

/** Everything a session's agent can use of Cortex. */
export const toolsFor = async ({ user_id }: Session): Promise<Tool[]> => [
  ...scheduleTools,
  ...connectionTools(user_id),
];
