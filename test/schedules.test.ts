import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { addUser } from "../server/auth/users.ts";
import { db } from "../server/db.ts";
import { runDue } from "../server/schedules/run.ts";
import { findSchedule, saveSchedule, setZone } from "../server/schedules/store.ts";
import { nextTime } from "../server/schedules/timing.ts";
import { addItem, listItems, listSessions } from "../server/sessions/store.ts";

const user = addUser("robin").id;
const start = { box: "box", folder: "/home/dev/work" };
const everyMorning = {
  text: "Look",
  timing: "0 9 * * *",
  session_id: null,
  start,
};
const overslept = (id: string) =>
  db.prepare("UPDATE schedules SET next_at = ? WHERE id = ?").run(Date.now() - 3 * 86_400_000, id);

test("days missed while Cortex was off are made up for once, and the next is in the future", async () => {
  const { id } = saveSchedule(user, everyMorning);
  overslept(id);
  runDue();
  runDue();
  await sleep(50); // the session cannot reach a box here, and ends
  assert.equal(listSessions(user).length, 1);
  const schedule = findSchedule(user, id)!;
  assert.ok(schedule.next_at! > Date.now());

  // The last session waits for an answer, so the next message waits too.
  addItem(schedule.last_id!, {
    type: "approval",
    data: { title: "", detail: "", answer: "waiting", action: { tool: "", input: {} } },
  });
  overslept(id);
  runDue();
  assert.equal(listItems(schedule.last_id!).filter(({ type }) => type === "user").length, 1);
  assert.equal(listSessions(user).length, 1);
});

test("a schedule whose account was removed still starts its session, which says so", async () => {
  const { id } = saveSchedule(user, {
    ...everyMorning,
    start: { ...start, model: { account_id: "removed", model: "m" } },
  });
  overslept(id);
  runDue();
  await sleep(50);
  const schedule = findSchedule(user, id)!;
  assert.equal(schedule.paused, 0);
  assert.ok(listItems(schedule.last_id!).some(({ type }) => type === "note"));
});

test("schedules move along when the user changes their time zone, but one that is due stays due", () => {
  const { id, next_at } = saveSchedule(user, { ...everyMorning, timing: "0 9 1 1 *" });
  const due = saveSchedule(user, everyMorning).id;
  overslept(due);
  const { next_at: dueAt } = findSchedule(user, due)!;
  setZone(user, "Asia/Tokyo");
  assert.equal(next_at! - findSchedule(user, id)!.next_at!, 9 * 3_600_000);
  assert.equal(findSchedule(user, due)!.next_at, dueAt);

  // It was due in Tokyo, and the same time is still to come in New York.
  const inTokyo = new Date(Date.now() + 9 * 3_600_000 + 60_000).toISOString().slice(0, 16);
  const once = saveSchedule(user, { ...everyMorning, timing: inTokyo }).id;
  overslept(once);
  setZone(user, "America/New_York");
  runDue();
  assert.equal(findSchedule(user, once), undefined);
});

test("a time is the user's own, also when the clocks change", () => {
  const day = (date: string) =>
    new Date(nextTime("0 9 * * *", "Europe/Berlin", new Date(date))!).toISOString();
  assert.equal(day("2027-03-27T12:00:00Z"), "2027-03-28T07:00:00.000Z"); // summer time began that night
  assert.equal(day("2027-01-10T12:00:00Z"), "2027-01-11T08:00:00.000Z");
  assert.throws(() => nextTime("* * * * * *", "UTC"), /five parts/);
});
