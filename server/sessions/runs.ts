// Runs sessions: sends messages to their agents, writes down what happens, and carries on after a break.

import { createHash, randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { kinds, serviceOf } from "../accounts/kinds.ts";
import { type Account, findAccount, offHere } from "../accounts/store.ts";
import { type LiveBox, openBox } from "../boxes/live.ts";
import { cleanUp } from "../boxes/scripts.ts";
import { choicesOf, pauseSchedulesOf } from "../boxes/store.ts";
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
import { installed } from "../engines/install.ts";
import { stopAgent } from "../engines/process.ts";
import { askUser, closeApprovals } from "./asking.ts";
import { instructionsFor } from "./instructions.ts";
import type { Item, Note, UserItem } from "./items.ts";
import { restoreSnapshot, takeSnapshot } from "./snapshots.ts";
import {
  addItem,
  closeAll,
  cutItems,
  findSession,
  forgetConversation,
  forgetSnapshots,
  getItem,
  getSession,
  listItems,
  listSessions,
  type Session,
  saveItem,
  saveSlashCommands,
  titleFrom,
  unfinishedSessions,
  updateSession,
} from "./store.ts";
import { transcript } from "./transcript.ts";
import { chatWriter } from "./writer.ts";

const engines: Record<"claude" | "agent", Engine> = { claude, agent };

function boxOf(sessionId: string) {
  const { user_id, box } = getSession(sessionId);
  return openBox(user_id, box);
}

/** A session that is working now. */
type Job = {
  token: string;
  stopped: AbortController;
  agent?: Agent;
  /** What its agent was started with, which the user can have changed for the next message. */
  startedWith?: Pick<Session, "account_id" | "model" | "mode" | "agent_mode">;
  finished: Promise<void>;
  /** A message waits for a new agent, also if the user goes back to the old model or mode meanwhile. */
  heldBack?: boolean;
};
const jobs = new Map<string, Job>();

/** Finds the session that a program in a box speaks for, with the account it works with now. */
export function sessionForToken(token: string) {
  for (const [id, { token: known, startedWith }] of jobs)
    if (known === token) return { ...getSession(id), account_id: startedWith?.account_id ?? null };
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
  passOn(sessionId, job, item as UserItem);
}

/** Gives a message to the agent at work. When this is too late, it is still unsent, and work() sends it next. */
function passOn(sessionId: string, job: Job, item: UserItem) {
  if (!isOutdated(sessionId, job)) return job.agent?.steer(item.id, asPrompt(item.data));
  const { open, working } = getSession(sessionId);
  job.heldBack = true;
  if (open || working === 2) replaceAgent(sessionId, job);
}

/** Ends an agent that has replied. work() then starts a new one for what is unsent. */
function replaceAgent(sessionId: string, job: Job) {
  updateSession(sessionId, { working: 1, open: 0 });
  closeApprovals(sessionId); // it can wait for an answer before it ends
  job.agent?.stop();
}

/** Another model or mode needs a new agent. */
function isOutdated(sessionId: string, { startedWith, heldBack }: Job) {
  if (heldBack) return true;
  const now = getSession(sessionId);
  const names = ["account_id", "model", "mode", "agent_mode"] as const;
  return startedWith !== undefined && names.some((name) => now[name] !== startedWith[name]);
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

/** The same when the user asks for it, who can then tell it to go on. */
export async function stopForUser(sessionId: string) {
  if (jobs.get(sessionId)?.stopped.signal.aborted) return stopSession(sessionId); // pressed twice
  const { working } = getSession(sessionId);
  await stopSession(sessionId);
  if (working) addItem(sessionId, { type: "note", data: { text: "Stopped.", stopped: true } });
}

/** Closes an agent that only stays open. */
export async function closeIfOpen(sessionId: string) {
  if (getSession(sessionId).open) await stopSession(sessionId);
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
  updateSession(
    sessionId,
    point ? { agent_point: point } : { agent_id: null, agent_point: null, told: null },
  );
}

/** Carries on with every session that was working when Cortex last stopped. */
export function resumeSessions() {
  closeAll();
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
      const session = findSession(sessionId);
      if (session)
        updateSession(sessionId, { working: 0, open: 0, ...(!session.open && { updated_at: Date.now() }) });
    });
}

/** Does something first that the user waits for. It is work of the session already, so a message that comes meanwhile waits. */
function workAfter(sessionId: string, first: () => Promise<void>): Promise<void> {
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  startWork(sessionId, async (job) => {
    try {
      await first();
      resolve();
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
    if (unsentIn(sessionId).length === 0 && !cutOff) return;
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
      await runOnce(sessionId, job, box);
      cutOff = false;
      failures = 0;
    } catch (error) {
      if (error instanceof ConversationGone) {
        const text =
          "The agent no longer had its side of this chat, so it gets the text of this chat instead.";
        addItem(sessionId, { type: "note", data: { text } });
        forgetConversation(sessionId);
        cutOff = true;
        continue;
      }
      // Whatever fails while the line to the box is broken, failed because of that.
      if (!(error instanceof ConnectionLost || box?.closed)) throw error;
      if (signal.aborted) return;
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

function accountOf({ user_id, account_id, box }: Session) {
  const account = findAccount(user_id, account_id);
  if (!account) throw new Error("The account this session used was removed. Choose another model.");
  if (!serviceOf(account)) throw new Error(`Cortex no longer has ${account.service}. Choose another model.`);
  if (choicesOf(user_id, box).without.includes(account.id)) throw new Error(offHere(account));
  return account;
}

/** The agent of another account cannot open the conversation of the one before, so it gets the chat as text. */
function handOver(sessionId: string, account: Account) {
  const { agent_id, agent_account } = getSession(sessionId);
  if (!agent_id || agent_account === account.id) return;
  forgetConversation(sessionId);
  saveSlashCommands(sessionId, []); // those were of the agent before
  const text = `${account.name} goes on from here. It was given the chat so far as text.`;
  addItem(sessionId, { type: "note", data: { text } });
}

/** What the session's agent needs, with the agent itself installed. */
async function prepare(sessionId: string, job: Job, box: LiveBox) {
  const account = accountOf(getSession(sessionId));
  handOver(sessionId, account);
  const session = getSession(sessionId);
  const { account_id, model, mode, agent_mode } = session;
  job.heldBack = false;
  job.startedWith = { account_id, model, mode, agent_mode };
  let note: Item | undefined;
  let installing = "";
  await installed(account, box, (name) => {
    installing = name;
    note = addItem(sessionId, {
      type: "note",
      data: { text: `Installing ${name} in this box. It can take a minute, and happens once.` },
    });
  });
  if (note) saveItem({ ...note, data: { text: `Installed ${installing} in this box.` } } as Item);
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
    quiet: choicesOf(session.user_id, session.box).quiet,
    instructions: instructionsFor(session),
  };
  return { engine: engines[kinds[account.kind].engine], setup };
}

async function runOnce(sessionId: string, job: Job, box: LiveBox) {
  const { engine, setup } = await prepare(sessionId, job, box);
  const session = getSession(sessionId);
  const [next] = unsentIn(sessionId);
  if (next) await copyFiles(next, box);
  if (job.stopped.signal.aborted) return;
  if (next && isOutdated(sessionId, job)) return; // changed during the above, so work() begins again
  const chat = chatWriter(sessionId);
  let agentId = "";
  job.agent = engine.start({
    ...setup,
    agentPoint: session.agent_point,
    prompt: promptFor(session, next),
    before: (id) => copyFiles(getItem(id) as UserItem, box),
    outdated: () => isOutdated(sessionId, job),
    untold() {
      const now = instructionsFor(getSession(sessionId));
      return hashOf(now) === getSession(sessionId).told ? "" : now;
    },
    ask: async (deed) => !job.stopped.signal.aborted && askUser(sessionId, deed),
    on(event) {
      // Whoever hears that it is done has its last words before that.
      if (event.type === "open" || event.type === "background") chat.save();
      if (event.type === "started") agentId = event.agentId;
      else if (event.type === "accepted") {
        updateSession(sessionId, { agent_id: agentId, agent_account: setup.account.id, agent_point: null });
        if (next) markSent(next);
      } else if (event.type === "steered") markSent(getItem(event.id) as UserItem);
      else if (event.type === "background" && !job.stopped.signal.aborted)
        updateSession(
          sessionId,
          event.only ? { working: 2, open: 0, seen: 0, updated_at: Date.now() } : { working: 1, open: 0 },
        );
      else if (event.type === "open" && !job.stopped.signal.aborted)
        updateSession(sessionId, { working: 0, open: 1, seen: 0, updated_at: Date.now() });
      else if (event.type === "told") updateSession(sessionId, { told: hashOf(event.instructions) });
      else if (event.type === "commands") {
        if (exists(sessionId)) saveSlashCommands(sessionId, event.commands);
      } else if (event.type === "title") nameSession(sessionId, event.title);
      else if (isForChat(event)) chat.write(event);
      const replied = event.type === "open" || (event.type === "background" && event.only);
      if (replied && isOutdated(sessionId, job) && unsentIn(sessionId).length > 0)
        replaceAgent(sessionId, job);
    },
  });
  for (const item of unsentIn(sessionId)) if (item.id !== next?.id) passOn(sessionId, job, item);
  try {
    await job.agent.done;
    // That it replied was news when it did, and not once more when it is closed.
    if (!job.stopped.signal.aborted && !getSession(sessionId).open) updateSession(sessionId, { seen: 0 });
  } catch (error) {
    if (job.stopped.signal.aborted) return; // the end of an agent we stopped is no problem
    if (!(error instanceof NotSignedIn)) throw error;
    const { id, name, kind } = setup.account;
    if (!kinds[kind].inBox) throw new Error(`${name} did not accept the API key.`);
    throw Object.assign(new Error(`Set up ${name} in this box to go on. (${error.message})`), { signIn: id });
  } finally {
    job.agent = undefined;
    chat.finish();
    closeApprovals(sessionId);
  }
}

const hashOf = (text: string) => createHash("sha256").update(text).digest("base64url");

/** Copies the files before a message, so that what follows can be undone. */
async function copyFiles(message: UserItem, box: LiveBox) {
  if (message.data.snapshot) return;
  const { session_id } = message;
  try {
    message.data.snapshot = await takeSnapshot(box, session_id, getSession(session_id).folder);
    saveItem(message);
  } catch (error) {
    if (box.closed) throw error;
    const text = `The files could not be copied before this message, so they cannot be put back to this point. ${(error as Error).message}`;
    addItem(session_id, { type: "note", data: { text } });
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
function promptFor({ id, agent_id }: Session, first?: UserItem): string | null {
  if (!first && agent_id) return null;
  const text = first ? asPrompt(first.data) : interrupted;
  if (agent_id) return text;
  // Also what the agent before did after this message came. What is unsent follows by itself.
  const earlier = listItems(id).filter((item) => item.type !== "user" || item.data.sent);
  if (earlier.length === 0) return text;
  return `This continues an earlier conversation, without what its steps gave back:\n\n${transcript(earlier, "short")}\n\n---\n\nThe next message:\n\n${text}`;
}

/**
 * Says who a message is from, so that an agent does not take another one's word for the user's. A command, such as
 * "/compact", has to come first.
 */
function asPrompt({ text, from }: UserItem["data"]) {
  if (!from) return text;
  return text.startsWith("/") ? `${text}\n\n(From ${from})` : `From ${from}:\n\n${text}`;
}

function markSent(item: UserItem) {
  item.data.sent = true;
  saveItem(item);
}
