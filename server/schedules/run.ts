// Sends the messages that are due. A laptop that slept wakes up to them: each is sent once, however late.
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
  const { user_id, text, box, folder, account_id, model, mode } = schedule;
  const sessionId =
    schedule.session_id ??
    addSession({ user_id, title: titleFrom(text), box, folder, account_id, model, mode }).id;
  markRun(schedule, sessionId); // first, so that nothing that goes wrong below can send it twice
  await sendMessage(sessionId, text, "Schedule");
  return sessionId;
}
