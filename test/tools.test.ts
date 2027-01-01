import assert from "node:assert/strict";
import { test } from "node:test";
import { addUser } from "../server/auth/users.ts";
import { saveChoices } from "../server/boxes/store.ts";
import { addConnection, getConnection, saveConnection } from "../server/connections/store.ts";
import { listMemories, saveMemory } from "../server/memories/store.ts";
import { findSchedule, listSchedules } from "../server/schedules/store.ts";
import { instructionsFor } from "../server/sessions/instructions.ts";
import { addItem, addSession, listItems, type Session } from "../server/sessions/store.ts";
import { answerApproval, useTool } from "../server/tools/approvals.ts";
import { toolsFor } from "../server/tools/list.ts";

const user = addUser("robin").id;
const place = { box: "box", folder: "/home/dev", account_id: null, model: "m" };
const start = (mode: Session["mode"], user_id = user, title = "A session") =>
  addSession({ ...place, user_id, title, mode });
const waiting = (session: Session) =>
  listItems(session.id).filter(
    ({ type, data }) => type === "approval" && "answer" in data && data.answer === "waiting",
  );

test("a tool the user allowed runs unasked in Auto, but never in Strict, and one that is off is gone", async () => {
  // Nothing listens there, so a tool that runs fails, and one that asks does not.
  const data = { url: "http://127.0.0.1:1/mcp", secret: "x", oauth: {}, tools: [] as object[] };
  data.tools = [{ name: "write", description: "", schema: { type: "object" }, reads: false }];
  const id = addConnection(user, { name: "Notes", kind: "mcp", data: data as never });
  const [strict, auto] = [start("strict"), start("auto")];
  assert.match(await useTool(auto, "notes_write", {}), /Waiting for the user/);
  await answerApproval(waiting(auto)[0]!, true, true);
  assert.deepEqual(getConnection(user, id).rules, { write: "allow" });
  await assert.rejects(useTool(auto, "notes_write", {}));
  assert.match(await useTool(strict, "notes_write", {}), /Waiting for the user/);

  saveConnection({ ...getConnection(user, id), rules: { write: "off" } });
  await assert.rejects(useTool(auto, "notes_write", {}), /no tool notes_write/);
});

test("a memory waits for the user also in Auto, and is then told to every session", async () => {
  const session = start("auto");
  const memory = { title: "Language", text: "Write British English.", always: true };
  await useTool(session, "save_memory", memory);
  assert.equal(listMemories(user).length, 0);
  await answerApproval(waiting(session)[0]!, true);
  assert.equal(listMemories(user)[0]!.text, memory.text);
});

test("an agent sees its own user's sessions only", async () => {
  const other = start("auto", addUser("sam").id, "Private plans");
  addItem(other.id, { type: "text", data: { text: "a secret" } });
  const session = start("auto");
  assert.doesNotMatch(await useTool(session, "read_sessions", {}), /Private plans/);
  await assert.rejects(useTool(session, "read_sessions", { id: other.id }), /no session/);
  await assert.rejects(useTool(session, "message_session", { id: other.id, text: "hi" }), /no session/);
  assert.ok(toolsFor(other).every(({ name }) => !name.startsWith("notes_")));
});

test("sessions in two boxes know nothing of each other until the user allows it in both", async () => {
  const sessionIn = (box: string, title: string) =>
    addSession({ ...place, user_id: user, title, mode: "auto", box });
  const [web, diary] = [sessionIn("web", "Look up trains"), sessionIn("diary", "Private letters")];
  addItem(diary.id, { type: "text", data: { text: "a secret" } });
  const contact = (box: string, others: "off" | "ask" | "allow") =>
    saveChoices(user, box, { git: true, memories: true, others, without: [], start: {} });

  contact("web", "allow"); // one side alone opens nothing
  assert.doesNotMatch(await useTool(web, "read_sessions", { search: "secret" }), /Private letters/);
  await assert.rejects(useTool(web, "read_sessions", { id: diary.id }), /no session/);
  await assert.rejects(useTool(web, "message_session", { id: diary.id, text: "hi" }), /no session/);

  contact("diary", "ask");
  assert.match(await useTool(web, "read_sessions", { id: diary.id }), /a secret/);
  assert.match(await useTool(web, "message_session", { id: diary.id, text: "hi" }), /Waiting for the user/);
});

test("an agent that changes when a schedule runs does not take it over from the session it belongs to", async () => {
  const [owner, other] = [start("auto"), start("auto")];
  await useTool(owner, "save_schedule", { text: "Look", timing: "0 9 * * *" });
  await answerApproval(waiting(owner)[0]!, true);
  const { id } = listSchedules(user).find(({ session_id }) => session_id === owner.id)!;
  await useTool(other, "save_schedule", { id, text: "Look", timing: "0 10 * * *" });
  await answerApproval(waiting(other)[0]!, true);
  const { session_id, timing } = findSchedule(user, id)!;
  assert.deepEqual({ session_id, timing }, { session_id: owner.id, timing: "0 10 * * *" });
});

test("a connection that is off for a box is not there for its agents", () => {
  const data = { secret: "x" };
  const id = addConnection(user, { name: "Diary", kind: "calendar", data });
  const has = (box: string) =>
    toolsFor({ ...start("auto"), box }).some(({ name }) => name.startsWith("diary_"));
  saveChoices(user, "web", { git: true, memories: true, others: "off", without: [id], start: {} });
  assert.deepEqual([has("web"), has("home")], [false, true]);
});

test("a box without memories neither tells its agents any nor lets them read one", async () => {
  const id = saveMemory(user, { title: "Invoices", text: "Pay within ten days.", always: true });
  saveMemory(user, { title: "Trip to the coast", text: "In May.", always: false });
  saveChoices(user, "free", { git: true, memories: false, others: "off", without: [], start: {} });
  const session = { ...start("auto"), box: "free" };
  assert.doesNotMatch(instructionsFor(session), /Invoices|ten days|coast/);
  await assert.rejects(useTool(session, "read_memory", { id }), /no tool/);
  assert.match(instructionsFor({ ...session, box: "home" }), /ten days/);
});
