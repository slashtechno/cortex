import { scheduleTools } from "../schedules/tools.ts";
import type { Session } from "../sessions/store.ts";
import type { Tool } from "./tool.ts";

/** Everything a session's agent can use of Cortex. */
export const toolsFor = async (_session: Session): Promise<Tool[]> => [...scheduleTools];
