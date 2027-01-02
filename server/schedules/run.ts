// Sends the messages that are due. A laptop that slept wakes up to them: each is sent once, however late.
import { findAccount } from "../accounts/store.ts";
import { choicesOf } from "../boxes/store.ts";
import { getSetting } from "../db.ts";
import { type Defaults, startWith } from "../sessions/defaults.ts";
import { sendMessage } from "../sessions/runs.ts";
import { addSession, findSession, titleFrom } from "../sessions/store.ts";
import { dueSchedules, markRun, pauseSchedule, type Schedule } from "./store.ts";

const everySeconds = 10;

export function startSchedules() {
  setInterval(runDue, everySeconds * 1000);
  runDue();
}

export function runDue() {
  for (const schedule of dueSchedules(Date.now())) {
    // While the last one is unfinished, such as when it waits for the user, the next would only pile up behind it.
    const last = schedule.last_id && findSession(schedule.last_id);
    if (last && (last.state === "working" || last.waiting)) continue;
    runSchedule(schedule).catch((error: Error) => {
      console.error(`Schedule ${schedule.id}: ${error.message}`);
      pauseSchedule(schedule, true);
    });
  }
}

export async function runSchedule(schedule: Schedule): Promise<string> {
  const { user_id, text } = schedule;
  const create = ({ box, folder, ...own }: NonNullable<Schedule["start"]>) => {
    const settings = getSetting<Defaults>(user_id, "defaults") ?? {};
    const { model: choice, mode } = startWith(settings, choicesOf(user_id, box).start, own);
    // Its account can have been removed since. The session then says so.
    const account_id = findAccount(user_id, choice?.account_id ?? null)?.id ?? null;
    const { model = "", agent_mode } = choice ?? {};
    return addSession({ user_id, title: titleFrom(text), box, folder, account_id, model, agent_mode, mode })
      .id;
  };
  const sessionId = schedule.session_id ?? create(schedule.start!);
  markRun(schedule, sessionId); // first, so that nothing that goes wrong below can send it twice
  sendMessage(sessionId, text, { from: "Schedule" });
  return sessionId;
}
