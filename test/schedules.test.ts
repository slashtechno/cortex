import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { addUser } from "../server/auth/users.ts";
import { db } from "../server/db.ts";
import { runDue } from "../server/schedules/run.ts";
import { getSchedule, saveSchedule } from "../server/schedules/store.ts";
import { nextTime } from "../server/schedules/timing.ts";
import { addItem, listItems, listSessions } from "../server/sessions/store.ts";

const user = addUser("robin").id;
const start = { box: "box", folder: "/home/dev/work", account_id: null, model: "m", mode: "auto" as const };
const everyMorning = {
  text: "Look",
  timing: "0 9 * * *",
  time_zone: "Europe/Berlin",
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
  const schedule = getSchedule(user, id)!;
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
  const { id } = saveSchedule(user, { ...everyMorning, start: { ...start, account_id: "removed" } });
  overslept(id);
  runDue();
  await sleep(50);
  const schedule = getSchedule(user, id)!;
  assert.equal(schedule.paused, 0);
  assert.ok(listItems(schedule.last_id!).some(({ type }) => type === "note"));
});

test("a time is the user's own, also when the clocks change", () => {
  const day = (date: string) =>
    new Date(nextTime("0 9 * * *", "Europe/Berlin", new Date(date))!).toISOString();
  assert.equal(day("2027-03-27T12:00:00Z"), "2027-03-28T07:00:00.000Z"); // summer time began that night
  assert.equal(day("2027-01-10T12:00:00Z"), "2027-01-11T08:00:00.000Z");
  assert.throws(() => nextTime("* * * * * *", "UTC"), /five parts/);
});
