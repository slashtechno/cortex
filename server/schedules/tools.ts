import { z } from "zod";
import { contact } from "../boxes/store.ts";
import { findSession, type Session } from "../sessions/store.ts";
import { clock, zoneOf } from "../time.ts";
import { type Tool, tool } from "../tools/tool.ts";
import { deleteSchedule, findSchedule, listSchedules, type Schedule, saveSchedule } from "./store.ts";
import { describeTiming, isOnce, nextTime } from "./timing.ts";

const inZone = (time: number | null, timeZone: string) =>
  time ? `${clock(time, timeZone)} ${timeZone}` : "never";

const line = ({ id, text, timing, next_at, paused, time_zone, session_id }: Schedule) =>
  `${id}: ${isOnce(timing) ? "once" : timing}, ${paused ? "paused" : `next ${inZone(next_at, time_zone)}`}, ${session_id ? `in session ${session_id}` : "a new session each time"}: ${text}`;

/** Schedules hold what the user asked for elsewhere, so an agent sees those of boxes its own has contact with. */
function inReach({ user_id, box }: Session, { session_id, start }: Schedule) {
  const other = start?.box ?? (session_id && findSession(session_id)?.box);
  return Boolean(other) && contact(user_id, box, other as string) !== "off";
}

function own(session: Session, id: string) {
  const schedule = findSchedule(session.user_id, id);
  if (!schedule || !inReach(session, schedule))
    throw new Error(`There is no schedule ${id}. See list_schedules.`);
  return schedule;
}

export const scheduleTools: Tool[] = [
  tool({
    name: "list_schedules",
    description: "Lists the user's schedules, and says what time it is for them.",
    input: z.object({}),
    run(_input, session) {
      const { user_id } = session;
      const mine = listSchedules(user_id).filter((schedule) => inReach(session, schedule));
      const list = mine.map(line).join("\n") || "There are none.";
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
        .optional()
        .describe(
          "True starts a new session each time, false goes on in this one. Without it a new schedule goes on in this one, and an existing one stays where it is.",
        ),
    }),
    asks: ({ id, text, timing, new_session }, session) => {
      nextTime(timing, zoneOf(session.user_id)); // a mistake goes back to the agent, not to the user
      const stays = id && own(session, id) && new_session === undefined;
      const where = stays
        ? "Where it runs stays the same."
        : new_session
          ? `In a new session each time, in ${session.folder}, with ${session.model}${session.mode === "ask" ? ", asking before every change" : ""}.`
          : "In this session.";
      return {
        title: `${id ? "Change a schedule" : "Create a schedule"}: ${describeTiming(timing)}`,
        detail: `${text}\n\n${where}`,
      };
    },
    run({ id, text, timing, new_session }, session) {
      const { user_id, box, folder, account_id, model, agent_mode, mode } = session;
      const old = id ? own(session, id) : undefined;
      let where: Pick<Schedule, "session_id" | "start"> = { session_id: session.id, start: null };
      if (old && new_session === undefined) where = old;
      if (new_session) {
        const choice = account_id ? { account_id, model, agent_mode } : undefined;
        where = { session_id: null, start: { box, folder, mode, model: choice } };
      }
      const time_zone = old?.time_zone ?? zoneOf(user_id);
      const { session_id, start } = where;
      const saved = saveSchedule(user_id, { text, timing, time_zone, session_id, start }, id);
      return `Saved. ${line(saved)}`;
    },
  }),
  tool({
    name: "delete_schedule",
    description: "Deletes a schedule.",
    input: z.object({ id: z.string() }),
    asks: ({ id }, session) => {
      const { text, timing } = own(session, id);
      return { title: `Delete a schedule: ${describeTiming(timing)}`, detail: text };
    },
    run({ id }, session) {
      deleteSchedule(own(session, id));
      return "Deleted.";
    },
  }),
];
