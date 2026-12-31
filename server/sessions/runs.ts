// Runs sessions: sends messages to their agents, writes down what happens, and carries on after a break.
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { kinds } from "../accounts/kinds.ts";
import { getAccount } from "../accounts/store.ts";
import { type LiveBox, openBox } from "../boxes/live.ts";
import { claude } from "../engines/claude.ts";
import { type Agent, type AgentEvent, ConnectionLost, type Run } from "../engines/engine.ts";
import { fx } from "../engines/fx.ts";
import { installed, programs } from "../engines/install.ts";
import { stopAgent } from "../engines/process.ts";
import { instructionsFor } from "./instructions.ts";
import type { Item } from "./items.ts";
import { restoreSnapshot, takeSnapshot } from "./snapshots.ts";
import {
  addItem,
  cutItems,
  findSession,
  getItem,
  getSession,
  listItems,
  saveItem,
  titleFrom,
  unfinishedSessions,
  updateSession,
} from "./store.ts";
import { transcript } from "./transcript.ts";

const engines = { claude, fx };

function boxOf(sessionId: string) {
  const { user_id, box } = getSession(sessionId);
  return openBox(user_id, box);
}

type UserItem = Extract<Item, { type: "user" }>;
type ApprovalItem = Extract<Item, { type: "approval" }>;

/** A session that is working now. */
type Job = { token: string; stopped: AbortController; agent?: Agent; finished: Promise<void> };
const jobs = new Map<string, Job>();

/** Approvals an agent is waiting on. The answer goes straight to it. */
const waiting = new Map<number, (allowed: boolean) => void>();

/** Finds the session that a program in a box speaks for. */
export function sessionForToken(token: string) {
  for (const [id, job] of jobs) if (job.token === token) return getSession(id);
}

/** Sends a message. If the agent is working, it gets the message between two steps. */
export async function sendMessage(sessionId: string, text: string, from?: string) {
  const item = addItem(sessionId, { type: "user", data: { text, from, sent: false } }) as UserItem;
  updateSession(sessionId, { updated_at: Date.now(), archived: 0 });
  const job = jobs.get(sessionId);
  if (!job) return startWork(sessionId);
  // When this is too late, the message is still unsent, and work() sends it next.
  if (await job.agent?.steer(text)) markSent(item);
}

export async function stopSession(sessionId: string) {
  const job = jobs.get(sessionId);
  if (!job) return;
  job.stopped.abort();
  job.agent?.stop();
  // An agent that does not listen is ended by its service, along with everything it started.
  const ended = await Promise.race([job.finished.then(() => true), sleep(5000)]);
  if (!ended) await stopAgent(await boxOf(sessionId), sessionId);
  await job.finished;
}

/** Goes back to an earlier message, changes it, and continues from there. */
export async function editMessage(sessionId: string, itemId: number, text: string, undoFiles: boolean) {
  await stopSession(sessionId);
  const session = getSession(sessionId);
  const message = getItem(itemId);
  if (message.type !== "user" || message.session_id !== sessionId)
    throw new Error("Only a message can be edited");
  if (undoFiles) {
    if (!message.data.snapshot) throw new Error("There is no copy of the files from before this message");
    await restoreSnapshot(await boxOf(sessionId), sessionId, session.folder, message.data.snapshot);
  }
  // An agent that marks points in its conversation goes back to the last one. Another starts a new
  // conversation, which is given the kept part of this chat (see promptFor).
  const point = listItems(sessionId)
    .filter((item) => item.id < itemId && item.type === "text")
    .map((item) => (item.data as { point?: string }).point)
    .findLast(Boolean);
  cutItems(sessionId, itemId);
  updateSession(sessionId, point ? { agent_point: point } : { agent_id: null, agent_point: null });
  await sendMessage(sessionId, text);
}

/** Answers an approval that an agent waits on. False if none does. */
export function answerAgent(item: ApprovalItem, allowed: boolean): boolean {
  const answer = waiting.get(item.id);
  if (!answer) return false;
  waiting.delete(item.id);
  saveItem({ ...item, data: { ...item.data, answer: allowed ? "allowed" : "refused" } });
  answer(allowed);
  return true;
}

/** Carries on with every session that was working when Cortex last stopped. */
export function resumeSessions() {
  for (const { id } of unfinishedSessions()) {
    closeApprovals(id);
    startWork(id, true);
  }
}

// ---- the work itself ----

function startWork(sessionId: string, cutOff = false) {
  const job: Job = { token: randomUUID(), stopped: new AbortController(), finished: Promise.resolve() };
  jobs.set(sessionId, job);
  updateSession(sessionId, { working: 1 });
  job.finished = work(sessionId, job, cutOff)
    .catch((error: Error) => {
      addItem(sessionId, { type: "note", data: { text: error.message, error: true } });
    })
    .finally(() => {
      jobs.delete(sessionId);
      closeApprovals(sessionId);
      if (exists(sessionId)) updateSession(sessionId, { working: 0, seen: 0, updated_at: Date.now() });
    });
}

const exists = (id: string) => findSession(id) !== undefined;

/** Runs the agent until every message has been answered. After a lost connection it tries again. */
async function work(sessionId: string, job: Job, cutOff: boolean) {
  const { signal } = job.stopped;
  let failures = 0;
  let outage: Item | undefined;
  while (!signal.aborted) {
    const unsent = listItems(sessionId).filter(
      (item) => item.type === "user" && !item.data.sent,
    ) as UserItem[];
    if (unsent.length === 0 && !cutOff) return;
    try {
      const box = await boxOf(sessionId);
      if (outage) saveItem({ ...outage, data: { text: "Lost the box for a while. Carried on." } } as Item);
      outage = undefined;
      await runOnce(sessionId, job, box, unsent);
      cutOff = false;
      failures = 0;
    } catch (error) {
      if (!(error instanceof ConnectionLost)) throw error;
      closeApprovals(sessionId);
      cutOff = true;
      outage ??= addItem(sessionId, { type: "note", data: { text: "Cannot reach the box. Trying again." } });
      const wait = [1, 2, 5, 10, 30][Math.min(failures++, 4)]!;
      await sleep(wait * 1000, undefined, { signal }).catch(() => {});
    }
  }
}

async function runOnce(sessionId: string, job: Job, box: LiveBox, unsent: UserItem[]) {
  const session = getSession(sessionId);
  const account = getAccount(session.user_id, session.account_id);
  if (!account) throw new Error("The account this session used was removed. Choose another model.");
  if (unsent[0] && !unsent[0].data.snapshot) {
    unsent[0].data.snapshot = await takeSnapshot(box, sessionId, session.folder);
    saveItem(unsent[0]);
  }
  const { engine } = kinds[account.kind];
  let setup: Item | undefined;
  await installed(box, engine, () => {
    const text = `Installing ${programs[engine].name} in this box. This happens once.`;
    setup = addItem(sessionId, { type: "note", data: { text } });
  });
  if (setup)
    saveItem({ ...setup, data: { text: `Installed ${programs[engine].name} in this box.` } } as Item);
  const chat = chatWriter(sessionId);
  let agentId = "";
  const run: Run = {
    sessionId,
    account,
    box,
    token: job.token,
    model: session.model,
    mode: session.mode,
    folder: session.folder,
    agentId: session.agent_id,
    agentPoint: session.agent_point,
    prompt: promptFor(session.agent_id, unsent),
    instructions: instructionsFor(session),
    ask: (title, detail) => askUser(sessionId, title, detail),
    on(event) {
      if (event.type === "started") agentId = event.agentId;
      else if (event.type === "accepted") {
        updateSession(sessionId, { agent_id: agentId, agent_point: null });
        for (const item of unsent) markSent(item);
      } else if (event.type === "signIn") {
        const text = `Sign in to ${account.name} in this box to go on.`;
        addItem(sessionId, { type: "note", data: { text, error: true, signIn: account.id } });
      } else if (event.type === "title") nameSession(sessionId, event.title);
      else chat.write(event);
    },
  };
  try {
    job.agent = engines[engine].start(run);
    if (job.stopped.signal.aborted) job.agent.stop();
    await job.agent.done;
  } catch (error) {
    if (!job.stopped.signal.aborted) throw error; // the end of an agent we stopped is no problem
  } finally {
    job.agent = undefined;
    chat.finish();
  }
}

/** Takes the agent's title, unless the user has already chosen one. */
function nameSession(sessionId: string, title: string) {
  if (!exists(sessionId)) return;
  const first = listItems(sessionId).find((item) => item.type === "user") as UserItem | undefined;
  if (first && getSession(sessionId).title === titleFrom(first.data.text))
    updateSession(sessionId, { title: title.replaceAll("`", "") });
}

/** The text for the agent, or null when there is nothing new and it should carry on. */
function promptFor(agentId: string | null, unsent: UserItem[]): string | null {
  const first = unsent[0];
  if (!first) return null;
  const text = unsent.map((item) => item.data.text).join("\n\n");
  if (agentId) return text;
  const earlier = listItems(first.session_id).filter((item) => item.id < first.id);
  if (earlier.length === 0) return text;
  return `This continues an earlier conversation:\n\n${transcript(earlier)}\n\n---\n\nThe next message:\n\n${text}`;
}

function markSent(item: UserItem) {
  item.data.sent = true;
  saveItem(item);
}

function askUser(sessionId: string, title: string, detail: string) {
  if (jobs.get(sessionId)?.stopped.signal.aborted) return Promise.resolve(false);
  const item = addItem(sessionId, { type: "approval", data: { title, detail, answer: "waiting" } });
  updateSession(sessionId, { seen: 0 });
  return new Promise<boolean>((resolve) => waiting.set(item.id, resolve));
}

/** Asks for something that Cortex does itself once it is allowed; see tools/approvals.ts. */
export function askForTool(sessionId: string, approval: Omit<ApprovalItem["data"], "answer">) {
  addItem(sessionId, { type: "approval", data: { ...approval, answer: "waiting" } });
  updateSession(sessionId, { seen: 0 });
}

/** Ends the approvals whose agent is no longer there to do what it asked about. */
function closeApprovals(sessionId: string) {
  for (const item of listItems(sessionId)) {
    if (item.type !== "approval" || item.data.answer !== "waiting" || item.data.action) continue;
    saveItem({ ...item, data: { ...item.data, answer: "gone" } });
    waiting.get(item.id)?.(false);
    waiting.delete(item.id);
  }
}

/** Writes an agent's text and steps to the chat. Text arrives in many small pieces, so it is saved a few times a second. */
function chatWriter(sessionId: string) {
  const rows = new Map<string, Item>();
  const unsaved = new Set<Item>();
  const save = () => {
    for (const item of unsaved) saveItem(item);
    unsaved.clear();
  };
  const timer = setInterval(save, 100);
  return {
    write(event: Extract<AgentEvent, { type: "text" | "thinking" | "step" | "note" }>) {
      if (event.type === "note") {
        addItem(sessionId, { type: "note", data: { text: event.text, error: event.error } });
        return;
      }
      const { type } = event;
      const key = type === "step" ? event.step.key : event.key;
      const data = type === "step" ? { ...event.step } : { text: event.text, point: event.point };
      const row = rows.get(key);
      if (row) {
        row.data = data;
        unsaved.add(row);
      } else rows.set(key, addItem(sessionId, { type, data } as Item));
    },
    finish() {
      clearInterval(timer);
      for (const row of rows.values()) {
        if (row.type !== "step" || row.data.status !== "running") continue;
        row.data.status = "failed";
        unsaved.add(row);
      }
      save();
    },
  };
}
