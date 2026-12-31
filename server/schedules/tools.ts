import { z } from "zod";
import { getSetting } from "../db.ts";
import { type Tool, tool } from "../tools/tool.ts";
import { deleteSchedule, getSchedule, listSchedules, type Schedule, saveSchedule } from "./store.ts";
import { describeTiming, isOnce, nextTime } from "./timing.ts";

/** Where the user last opened Cortex. A box has the time zone of its server, which says nothing about them. */
const zoneOf = (userId: string) => getSetting<string>(userId, "timeZone") ?? "UTC";

const inZone = (time: number | null, timeZone: string) =>
  time ? `${new Date(time).toLocaleString("sv-SE", { timeZone })} ${timeZone}` : "never";

const line = ({ id, text, timing, next_at, paused, time_zone, session_id }: Schedule) =>
  `${id}: ${isOnce(timing) ? "once" : timing}, ${paused ? "paused" : `next ${inZone(next_at, time_zone)}`}, ${session_id ? `in session ${session_id}` : "a new session each time"}: ${text}`;

function own(userId: string, id: string) {
  const schedule = getSchedule(userId, id);
  if (!schedule) throw new Error(`There is no schedule ${id}. See list_schedules.`);
  return schedule;
}

export const scheduleTools: Tool[] = [
  tool({
    name: "list_schedules",
    description: "Lists the user's schedules, and says what time it is for them.",
    input: z.object({}),
    run(_input, { user_id }) {
      const list = listSchedules(user_id).map(line).join("\n") || "There are none.";
      return `It is ${inZone(Date.now(), zoneOf(user_id))}.\n${list}`;
    },
  }),
  tool({
    name: "save_schedule",
    description:
      "Creates a schedule, or changes one. At each time, the text is sent as a message to an agent, which then does what it says. Use it when the user wants something later or regularly.",
    input: z.object({
      id: z.string().optional().describe("Only to change an existing schedule."),
      text: z.string().min(1).describe("The message: everything the agent needs to know."),
      timing: z
        .string()
        .describe(
          "In the user's own time: a cron line with five parts to repeat, or a time such as 2027-01-31T09:00 for once.",
        ),
      new_session: z
        .boolean()
        .default(false)
        .describe("Start a new session each time, instead of going on in this one."),
    }),
    asks: ({ id, text, timing, new_session }, { user_id }) => {
      nextTime(timing, zoneOf(user_id)); // a mistake goes back to the agent, not to the user
      if (id) own(user_id, id);
      const where = new_session ? "In a new session each time." : "In this session.";
      return {
        title: `${id ? "Change a schedule" : "Create a schedule"}: ${describeTiming(timing)}`,
        detail: `${text}\n\n${where}`,
      };
    },
    run({ id, text, timing, new_session }, session) {
      const { user_id, box, folder, account_id, model, mode } = session;
      const saved = saveSchedule(
        user_id,
        {
          ...{ text, timing, box, folder, account_id, model, mode },
          time_zone: zoneOf(user_id),
          session_id: new_session ? null : session.id,
        },
        id,
      );
      return `Saved. ${line(saved)}`;
    },
  }),
  tool({
    name: "delete_schedule",
    description: "Deletes a schedule.",
    input: z.object({ id: z.string() }),
    asks: ({ id }, { user_id }) => {
      const { text, timing } = own(user_id, id);
      return { title: `Delete a schedule: ${describeTiming(timing)}`, detail: text };
    },
    run({ id }, { user_id }) {
      deleteSchedule(own(user_id, id));
      return "Deleted.";
    },
  }),
];
