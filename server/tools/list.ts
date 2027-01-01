import { choicesOf } from "../boxes/store.ts";
import { connectionTools } from "../connections/tools.ts";
import { memoryTools } from "../memories/tools.ts";
import { scheduleTools } from "../schedules/tools.ts";
import type { Session } from "../sessions/store.ts";
import { sessionTools } from "../sessions/tools.ts";
import { searchTools } from "./search.ts";
import type { Tool } from "./tool.ts";
import { withdrawRequest } from "./withdraw.ts";

/** Everything a session's agent can use of Cortex. */
export const toolsFor = (session: Session): Tool[] => [
  ...scheduleTools,
  ...(choicesOf(session.user_id, session.box).memories ? memoryTools : []),
  ...sessionTools,
  withdrawRequest,
  ...searchTools(session),
  ...connectionTools(session.user_id, session.box),
];
