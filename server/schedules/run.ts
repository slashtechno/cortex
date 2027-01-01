// Sends the messages that are due. A laptop that slept wakes up to them: each is sent once, however late.
import { getAccount } from "../accounts/store.ts";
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
    if (last && (last.working || last.waiting)) continue;
    runSchedule(schedule).catch((error: Error) => {
      console.error(`Schedule ${schedule.id}: ${error.message}`);
      pauseSchedule(schedule, true);
    });
  }
}

export async function runSchedule(schedule: Schedule): Promise<string> {
  const { user_id, text } = schedule;
  const create = (start: NonNullable<Schedule["start"]>) => {
    // Its account can have been removed since. The session then says so.
    const account_id = getAccount(user_id, start.account_id)?.id ?? null;
    return addSession({ user_id, title: titleFrom(text), ...start, account_id }).id;
  };
  const sessionId = schedule.session_id ?? create(schedule.start!);
  markRun(schedule, sessionId); // first, so that nothing that goes wrong below can send it twice
  sendMessage(sessionId, text, { from: "Schedule" });
  return sessionId;
}
