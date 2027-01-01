// Runs sessions: sends messages to their agents, writes down what happens, and carries on after a break.

import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { kinds } from "../accounts/kinds.ts";
import { findAccount } from "../accounts/store.ts";
import { type LiveBox, openBox } from "../boxes/live.ts";
import { cleanUp } from "../boxes/scripts.ts";
import { pauseSchedulesOf } from "../boxes/store.ts";
import { agent } from "../engines/agent.ts";
import { claude } from "../engines/claude.ts";
import {
  type Agent,
  ConnectionLost,
  ConversationGone,
  type Engine,
  interrupted,
  isForChat,
  NotSignedIn,
  type Setup,
} from "../engines/engine.ts";
import { fx } from "../engines/fx.ts";
import { installed, programs } from "../engines/install.ts";
import { stopAgent, terminalCommand, watchTerminal } from "../engines/process.ts";
import { instructionsFor } from "./instructions.ts";
import { type ApprovalItem, type Deed, goOn, type Item, type Note, type UserItem } from "./items.ts";
import { restoreSnapshot, takeSnapshot } from "./snapshots.ts";
import {
  addItem,
  cutItems,
  findSession,
  forgetConversation,
  forgetSnapshots,
  getItem,
  getSession,
  listItems,
  listSessions,
  moveToEnd,
  type Session,
  saveAnswer,
  saveItem,
  titleFrom,
  unfinishedSessions,
  updateSession,
} from "./store.ts";
import { transcript } from "./transcript.ts";
import { chatWriter } from "./writer.ts";

const engines: Record<"claude" | "fx" | "agent", Engine> = { claude, fx, agent };

function boxOf(sessionId: string) {
  const { user_id, box } = getSession(sessionId);
  return openBox(user_id, box);
}

/** A session that is working now. */
type Job = {
  token: string;
  stopped: AbortController;
  agent?: Agent;
  /** The account it works with, which the user can have changed for the next reply. */
  accountId?: string;
  finished: Promise<void>;
};
const jobs = new Map<string, Job>();

/** Approvals an agent is waiting on. The answer goes straight to it. */
const waiting = new Map<number, (allowed: boolean) => void>();

/** Finds the session that a program in a box speaks for, with the account it works with now. */
export function sessionForToken(token: string) {
  for (const [id, { token: known, accountId = null }] of jobs)
    if (known === token) return { ...getSession(id), account_id: accountId };
}

/** Sends a message. If the agent is working, it gets the message between two steps. */
export function sendMessage(
  sessionId: string,
  text: string,
  more: Omit<UserItem["data"], "text" | "sent"> = {},
) {
  const item = addItem(sessionId, { type: "user", data: { ...more, text, sent: false } });
  updateSession(sessionId, { updated_at: Date.now(), archived: 0 });
  const job = jobs.get(sessionId);
  if (!job) {
    startWork(sessionId, (job) => work(sessionId, job));
    return;
  }
  // When this is too late, the message is still unsent, and work() sends it next.
  job.agent?.steer(item.id, asPrompt(item.data));
}

export async function stopSession(sessionId: string) {
  const job = jobs.get(sessionId);
  if (!job) return;
  job.stopped.abort();
  job.agent?.stop();
  // An agent that does not listen is ended by its service, along with everything it started.
  const ended = await Promise.race([job.finished.then(() => true), sleep(5000)]);
  if (!ended)
    await boxOf(sessionId)
      .then((box) => stopAgent(box, sessionId))
      .catch((error) => console.error(`Stopping session ${sessionId}:`, error.message));
  await job.finished;
}

/** What a session is busy with, or nothing. */
export function busyWith(sessionId: string): string {
  if (!jobs.has(sessionId)) return "";
  const { terminal, working } = getSession(sessionId);
  if (terminal !== null) return "It is open in another terminal.";
  return working === 2 ? "Something it started still runs." : "It is working.";
}

/** Gets a session ready for a terminal in its box, and returns the command that opens it there. */
export async function openInTerminal(sessionId: string, stopFirst = false): Promise<string> {
  const session = getSession(sessionId);
  const account = accountOf(session);
  const { inTerminal, history } = engines[kinds[account.kind].engine];
  // All of this before stopping it, or its work would be cut off for nothing.
  if (!inTerminal || !history)
    throw new Error(`${account.name} cannot open it. Start the agent itself here instead.`);
  if (!session.agent_id)
    throw new Error("Nothing has been said in it yet. Send the first message in Cortex.");
  const message = jobs.has(sessionId) && session.terminal === null ? goOn : undefined;
  if (stopFirst) await stopSession(sessionId);
  if (stopFirst && message)
    addItem(sessionId, { type: "note", data: { text: "Stopped, to go on in a terminal.", stopped: true } });
  if (jobs.has(sessionId))
    throw new Error(`${busyWith(sessionId)} Run cortex again to stop it and go on here.`);
  return workAfter(sessionId, async (job) => {
    const { setup } = await prepare(sessionId, job, await boxOf(sessionId));
    const last = (await history(setup)).at(-1)?.id ?? "";
    const command = await inTerminal(setup, message);
    await stopAgent(setup.box, sessionId); // reading the history may have used its service
    // What was said in an earlier terminal may not have been read yet.
    updateSession(sessionId, { terminal: getSession(sessionId).terminal ?? last, seen: 1 });
    return terminalCommand(setup.box, sessionId, setup.folder, command);
  });
}

/** Takes Cortex out of a box. Its sessions go to the archive, where their chats can still be read. */
export async function leaveBox(userId: string, name: string) {
  const box = await openBox(userId, name);
  const sessions = listSessions(userId).filter((session) => session.box === name);
  await stopSessionsOf(userId, name);
  pauseSchedulesOf(userId, name);
  for (const { id } of sessions) {
    forgetSnapshots(id);
    forgetConversation(id, { archived: 1, seen: 1 });
  }
  const { code, err } = await box.run(cleanUp);
  box.close();
  if (code !== 0) throw new Error(err.trim() || "Not everything could be removed. Try again.");
}

/** Goes back to an earlier message, changes it, and continues from there. */
export async function editMessage(
  sessionId: string,
  itemId: number,
  { text, key, undoFiles }: { text: string; key: string; undoFiles: boolean },
) {
  const message = getItem(itemId);
  if (message.type !== "user" || message.session_id !== sessionId)
    throw new Error("Only a message can be edited");
  const { snapshot } = message.data;
  if (undoFiles && !snapshot) throw new Error("There is no copy of the files from before this message");
  await stopSession(sessionId);
  await workAfter(sessionId, async () => {
    const last = listItems(sessionId).at(-1)!.id;
    if (undoFiles) await restoreSnapshot(await boxOf(sessionId), getSession(sessionId).folder, snapshot!);
    goBack(sessionId, itemId);
    const arrived = unsentIn(sessionId, last);
    cutItems(sessionId, itemId);
    // The files from before it are still the ones to compare with and to go back to.
    addItem(sessionId, { type: "user", data: { text, key, snapshot, sent: false } });
    for (const { data } of arrived) addItem(sessionId, { type: "user", data });
    updateSession(sessionId, { archived: 0 });
  });
}

/** Makes the agent forget a message and what followed it. */
function goBack(sessionId: string, itemId: number) {
  // An agent that marks points in its conversation goes back to the last one. Another starts a new
  // conversation, which is given the kept part of this chat (see promptFor).
  const point = listItems(sessionId)
    .filter((item) => item.id < itemId && item.type === "text")
    .map((item) => (item.data as { point?: string }).point)
    .findLast(Boolean);
  updateSession(sessionId, point ? { agent_point: point } : { agent_id: null, agent_point: null });
}

/** Answers an approval that an agent waits on. False if none does. */
export function answerAgent(item: ApprovalItem, allowed: boolean): boolean {
  const answer = waiting.get(item.id);
  if (!answer) return false;
  waiting.delete(item.id);
  saveAnswer(item, allowed ? "allowed" : "refused");
  answer(allowed);
  return true;
}

/** Carries on with every session that was working when Cortex last stopped. */
export function resumeSessions() {
  for (const { id } of unfinishedSessions()) {
    closeApprovals(id);
    carryOn(id);
  }
}

/** Goes on after a problem, from where the agent was. */
export function carryOn(sessionId: string) {
  if (!jobs.has(sessionId)) startWork(sessionId, (job) => work(sessionId, job, true));
}

/** Stops what works in a box, or in all of them. Otherwise it would start a stopped box again to carry on. */
export async function stopSessionsOf(userId: string, box?: string) {
  const working = () =>
    listSessions(userId).filter((session) => (!box || session.box === box) && jobs.has(session.id));
  // Again, because a message or a schedule can start one while the others stop.
  while (working().length > 0) await Promise.all(working().map(({ id }) => stopSession(id)));
}

// ---- the work itself ----

function startWork(sessionId: string, run: (job: Job) => Promise<void>) {
  const job: Job = {
    token: randomUUID(),
    stopped: new AbortController(),
    finished: Promise.resolve(),
  };
  jobs.set(sessionId, job);
  updateSession(sessionId, { working: 1 });
  job.finished = run(job)
    .catch((error: Error & Pick<Note, "signIn">) => {
      console.error(`Session ${sessionId}:`, error);
      if (!exists(sessionId)) return;
      const { message: text, signIn } = error;
      addItem(sessionId, { type: "note", data: { text, error: true, ...(signIn && { signIn }) } });
      updateSession(sessionId, { seen: 0 });
    })
    .finally(() => {
      jobs.delete(sessionId);
      closeApprovals(sessionId);
      if (exists(sessionId)) updateSession(sessionId, { working: 0, updated_at: Date.now() });
    });
}

/** Does something first that the user waits for. It is work of the session already, so a message that comes meanwhile waits. */
function workAfter<Result>(sessionId: string, first: (job: Job) => Promise<Result>): Promise<Result> {
  const { promise, resolve, reject } = Promise.withResolvers<Result>();
  startWork(sessionId, async (job) => {
    try {
      resolve(await first(job));
    } catch (error) {
      return reject(error);
    }
    await work(sessionId, job);
  });
  return promise;
}

const exists = (id: string) => findSession(id) !== undefined;

/** Runs the agent until every message has been answered. After a lost connection it tries again. */
async function work(sessionId: string, job: Job, cutOff = false) {
  const { signal } = job.stopped;
  const stopped = new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve()));
  let failures = 0;
  let outage: Item | undefined;
  while (!signal.aborted) {
    const inTerminal = getSession(sessionId).terminal !== null;
    const unsent = unsentIn(sessionId);
    if (unsent.length === 0 && !cutOff && !inTerminal) return;
    let box: LiveBox | undefined;
    try {
      const opening = boxOf(sessionId);
      box = (await Promise.race([opening, stopped])) ?? undefined;
      if (!box) {
        // Stop does not wait for a slow pouch. What still works there from before is stopped once it answers.
        opening.then((late) => stopAgent(late, sessionId)).catch(() => {});
        return;
      }
      if (outage) saveItem({ ...outage, data: { text: "Lost the box for a while. Carried on." } } as Item);
      outage = undefined;
      await (inTerminal ? followTerminal(sessionId, job, box) : runOnce(sessionId, job, box, unsent));
      cutOff = false;
      failures = 0;
    } catch (error) {
      if (error instanceof ConversationGone) {
        const text = "The agent no longer had this conversation, so it gets the text of this chat instead.";
        addItem(sessionId, { type: "note", data: { text } });
        forgetConversation(sessionId);
        cutOff = true;
        continue;
      }
      // Whatever fails while the line to the box is broken, failed because of that.
      if (!(error instanceof ConnectionLost || box?.closed)) throw error;
      if (signal.aborted) return;
      closeApprovals(sessionId);
      updateSession(sessionId, { working: 1 }); // no longer only in the background, or a schedule would send more
      cutOff = true;
      outage ??= addItem(sessionId, {
        type: "note",
        data: { text: `Cannot reach the box. Trying again. (${(error as Error).message})` },
      });
      const wait = [1, 2, 5, 10, 30][Math.min(failures++, 4)]!;
      await sleep(wait * 1000, undefined, { signal }).catch(() => {});
    }
  }
}

const unsentIn = (sessionId: string, after = 0) =>
  listItems(sessionId).filter(
    (item) => item.id > after && item.type === "user" && !item.data.sent,
  ) as UserItem[];

function accountOf({ user_id, account_id }: Session) {
  const account = findAccount(user_id, account_id);
  if (!account) throw new Error("The account this session used was removed. Choose another model.");
  return account;
}

/** What the session's agent needs, with the agent itself installed. */
async function prepare(sessionId: string, job: Job, box: LiveBox) {
  const session = getSession(sessionId);
  const account = accountOf(session);
  job.accountId = account.id;
  const { engine } = kinds[account.kind];
  if (engine !== "agent") {
    let note: Item | undefined;
    await installed(box, engine, () => {
      const text = `Installing ${programs[engine].name} in this box. This happens once.`;
      note = addItem(sessionId, { type: "note", data: { text } });
    });
    if (note)
      saveItem({ ...note, data: { text: `Installed ${programs[engine].name} in this box.` } } as Item);
  }
  const setup: Setup = {
    sessionId,
    account,
    box,
    token: job.token,
    model: session.model,
    mode: session.mode,
    agentMode: session.agent_mode,
    folder: session.folder,
    agentId: session.agent_id,
    instructions: instructionsFor(session),
  };
  return { engine: engines[engine], setup };
}

/** Waits until the user leaves the terminal, then adds what was said there to the chat. */
async function followTerminal(sessionId: string, job: Job, box: LiveBox) {
  const { engine, setup } = await prepare(sessionId, job, box);
  job.agent = watchTerminal(box, sessionId);
  if (job.stopped.signal.aborted) job.agent.stop();
  await job.agent.done;
  job.agent = undefined;
  const turns = await engine.history!(setup); // openInTerminal made sure that it can
  const before = turns.findIndex(({ id }) => id === getSession(sessionId).terminal);
  const added = turns.slice(before + 1);
  if (added.length > 0) addItem(sessionId, { type: "note", data: { text: "Continued in a terminal." } });
  for (const { text, events } of added) {
    addItem(sessionId, { type: "user", data: { text, sent: true } });
    const chat = chatWriter(sessionId);
    for (const event of events) chat.write(event);
    chat.finish();
  }
  if (added.length > 0) for (const item of unsentIn(sessionId)) moveToEnd(item);
  updateSession(sessionId, { terminal: null });
}

async function runOnce(sessionId: string, job: Job, box: LiveBox, unsent: UserItem[]) {
  const { engine, setup } = await prepare(sessionId, job, box);
  const session = getSession(sessionId);
  if (unsent[0] && !unsent[0].data.snapshot) {
    try {
      unsent[0].data.snapshot = await takeSnapshot(box, sessionId, session.folder);
      saveItem(unsent[0]);
    } catch (error) {
      if (box.closed) throw error;
      const text = `The files could not be copied before this message, so they cannot be put back to this point. ${(error as Error).message}`;
      addItem(sessionId, { type: "note", data: { text } });
    }
  }
  if (job.stopped.signal.aborted) return;
  const chat = chatWriter(sessionId);
  let agentId = "";
  job.agent = engine.start({
    ...setup,
    agentPoint: session.agent_point,
    prompt: promptFor(session, unsent),
    ask: (deed) => askUser(sessionId, deed),
    on(event) {
      if (event.type === "started") agentId = event.agentId;
      else if (event.type === "accepted") {
        // The user can have changed the account meanwhile. Its agent cannot open this one's conversation.
        if (getSession(sessionId).account_id === setup.account.id)
          updateSession(sessionId, { agent_id: agentId, agent_point: null });
        for (const item of unsent) markSent(item);
      } else if (event.type === "steered") markSent(getItem(event.id) as UserItem);
      else if (event.type === "background" && !job.stopped.signal.aborted)
        updateSession(
          sessionId,
          event.only ? { working: 2, seen: 0, updated_at: Date.now() } : { working: 1 },
        );
      else if (event.type === "title") nameSession(sessionId, event.title);
      else if (isForChat(event)) chat.write(event);
    },
  });
  try {
    await job.agent.done;
    if (!job.stopped.signal.aborted) updateSession(sessionId, { seen: 0 });
  } catch (error) {
    if (job.stopped.signal.aborted) return; // the end of an agent we stopped is no problem
    if (!(error instanceof NotSignedIn)) throw error;
    const { id, name, kind } = setup.account;
    if (!kinds[kind].inBox) throw new Error(`${name} did not accept the API key.`);
    throw Object.assign(new Error(`Set up ${name} in this box to go on. (${error.message})`), { signIn: id });
  } finally {
    job.agent = undefined;
    chat.finish();
  }
}

/** Takes the agent's title, unless the user has already chosen one. */
function nameSession(sessionId: string, title: string) {
  if (!exists(sessionId)) return;
  const first = listItems(sessionId).find((item) => item.type === "user") as UserItem | undefined;
  const name = title.replaceAll("`", "").trim(); // some models answer with nothing else
  if (name && first && getSession(sessionId).title === titleFrom(first.data.text))
    updateSession(sessionId, { title: name });
}

/** The text for the agent, or null when there is nothing new and it should carry on. */
function promptFor({ id, agent_id }: Session, unsent: UserItem[]): string | null {
  const first = unsent[0];
  if (!first && agent_id) return null;
  const text = first ? unsent.map(({ data }) => asPrompt(data)).join("\n\n") : interrupted;
  if (agent_id) return text;
  const earlier = listItems(id).filter((item) => !first || item.id < first.id);
  if (earlier.length === 0) return text;
  return `This continues an earlier conversation:\n\n${transcript(earlier)}\n\n---\n\nThe next message:\n\n${text}`;
}

/** Says who a message is from, so that an agent does not take another one's word for the user's. */
const asPrompt = ({ text, from }: UserItem["data"]) => (from ? `From ${from}:\n\n${text}` : text);

function markSent(item: UserItem) {
  item.data.sent = true;
  saveItem(item);
}

function askUser(sessionId: string, { input = "", ...deed }: Deed) {
  if (jobs.get(sessionId)?.stopped.signal.aborted) return Promise.resolve(false);
  const id = askForTool(sessionId, { ...deed, detail: input });
  return new Promise<boolean>((resolve) => waiting.set(id, resolve));
}

/** Asks for something the agent does not wait for; see tools/approvals.ts. Gives back its number. */
export function askForTool(sessionId: string, approval: Omit<ApprovalItem["data"], "answer">) {
  const { id } = addItem(sessionId, { type: "approval", data: { ...approval, answer: "waiting" } });
  updateSession(sessionId, { seen: 0 });
  return id;
}

/** Ends the approvals whose agent is no longer there to do what it asked about. */
function closeApprovals(sessionId: string) {
  for (const item of listItems(sessionId)) {
    if (item.type !== "approval" || item.data.answer !== "waiting") continue;
    if (item.data.action || item.data.site) continue;
    saveAnswer(item, "gone");
    waiting.get(item.id)?.(false);
    waiting.delete(item.id);
  }
}
