// Renders a task's log into model messages: the latest context.set is the prefix, and later events append to it.
import { estimateTokens, stripHidden, type SkillInfo, type TaskEvent, type ToolCall, type ToolDef } from "@cortex/shared";
import type { ChatMessage } from "../ports/model.ts";
import { BUILTIN_DIR } from "../ports/skills.ts";
import { staged } from "../gate/index.ts";
import { IMAGE_TOKENS, isImageName, shownImage } from "../tools/image.ts";

export const SYSTEM_TEXT = [
  "Cortex carries out tasks for one person, using its tools.",
  "Files and commands are on a Linux machine of Cortex's own, not the user's. A file linked in a reply, such as [notes](notes.md), opens beside the task.",
  "Only saved memories carry over to later tasks, and only scheduled work runs later.",
  "Write plainly and briefly. Use Markdown. Write math between $ and $.",
].join("\n");

type PrefixParts = { memories: string; skills: SkillInfo[]; project?: string; folder?: string; browser?: string; variables?: string[] };

const placeLines = (o: PrefixParts) =>
  [
    o.project && `This task is in the project ${o.project}.`,
    o.folder && `Commands and relative paths already start in its own folder, ${o.folder}/.`,
    o.browser && `The user chose their own browser, ${o.browser}, for this task.`,
    o.variables?.length && `Commands have these environment variables, set by the user: ${o.variables.join(", ")}.`,
  ]
    .filter(Boolean)
    .join("\n");

// From the task's folder, tasks/<task>.
const skillsText = (skills: SkillInfo[]) =>
  skills.length
    ? [
        "Skills: written instructions for recurring work. Read a skill's file before following it.",
        ...skills.map((s) => `- ${s.name}: ${s.description || "(no description)"} (../../skills/${s.builtin ? `${BUILTIN_DIR}/` : ""}${s.name}/SKILL.md)`),
      ].join("\n")
    : "";

/** The system text: what Cortex is, then the memories and skills this task loads. Skills are read from their files on demand. */
export function systemText(o: PrefixParts): string {
  // No time here: the system text is kept byte for byte, so a time in it would be read as the time now.
  return [[SYSTEM_TEXT, placeLines(o)].filter(Boolean).join("\n"), o.memories, skillsText(o.skills)].filter(Boolean).join("\n\n");
}

/** What a task is told when its memories, skills, project, browser or environment variables changed since its prefix: the whole current set, which replaces the earlier one. */
export function updateText(o: PrefixParts): string {
  return [
    "The saved memories, skills, project, browser or environment variables changed since this task began. These replace the ones given before.",
    o.project ? "" : "This task is in the Uncategorized project.",
    placeLines(o),
    o.memories || "No saved memories.",
    skillsText(o.skills) || "Skills: none.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** The last event a step had read; input after it is still unanswered, even where the log has it before the reply. */
export const readUpTo = (step: Extract<TaskEvent, { type: "message.assistant" }>) => step.data.readSeq ?? step.seq - 1;

/** The latest compaction: its summary stands for everything before its `keepFrom`. */
export const latestSummary = (events: TaskEvent[]) => events.findLast((e): e is Extract<TaskEvent, { type: "context.set" }> => e.type === "context.set" && !!e.data.summary);

/** What the task was last given after its prefix; a compaction takes it into the prefix, so an earlier one no longer counts. */
export function latestUpdate(events: TaskEvent[]) {
  const update = events.findLast((e) => e.type === "context.updated");
  return update && update.seq > (latestSummary(events)?.seq ?? -1) ? update : undefined;
}

/** The system text the model now works from. */
export const givenSystem = (events: TaskEvent[]): string | null => (latestUpdate(events) ?? events.findLast((e) => e.type === "context.set"))?.data.system ?? null;

/** A rough token count of messages, their images and the tools offered with them. */
export const messagesTokens = (messages: ChatMessage[], tools: ToolDef[] = []) =>
  estimateTokens(messages.map((m) => (m.role === "assistant" ? (m.thinking ?? "") + m.text + (m.toolCalls.length ? JSON.stringify(m.toolCalls) : "") : m.text)).join("")) +
  messages.reduce((n, m) => n + (m.role === "user" ? (m.images?.length ?? 0) * IMAGE_TOKENS : 0), 0) +
  (tools.length ? estimateTokens(JSON.stringify(tools)) : 0);

// The latest context.set gives the system text. One carrying a summary replaces everything before its `keepFrom`.
// Tool output and notices, whose text comes from outside, lose invisible characters here; what the user or a model wrote is sent as it is.
// Images are named by path only; `withImages` reads them in before a request is sent.

/** A moment as the user's clock shows it, with its offset. */
export type Clock = (at: number) => string;

/** The images an event brings: a user message's attachments or an image a tool read. */
export const imagesOf = (e: TaskEvent) => (e.type === "message.user" ? (e.data.attachments ?? []).filter(isImageName) : e.type === "tool.finished" && e.data.image ? [e.data.image] : []);

// Up to KEPT_IMAGES stay attached and older ones leave DROPPED_TOGETHER at a time, so a model server's prompt cache is not broken at every new image.
const KEPT_IMAGES = 6;
/** The end of each thought kept past a compaction: one long thought could refill a small window. */
const KEPT_THINKING = 4000;
const DROPPED_TOGETHER = 3;

/**
 * Whether an event's images are attached: the latest few, those no step has looked at yet, and the user's latest message's for its whole turn.
 * The rest are named, so a task that views many screenshots never resends them all. A step that only thought did not look;
 * after a server's 413 (an `oversize` notice) everything before it is named instead.
 */
function imageRule(events: TaskEvent[]): (e: TaskEvent) => boolean {
  const looked = events.findLast((e): e is Extract<TaskEvent, { type: "message.assistant" }> => e.type === "message.assistant" && (!!e.data.text.trim() || e.data.toolCalls.length > 0));
  const seen = looked ? readUpTo(looked) : -1;
  const oversize = events.findLast((e) => e.type === "notice" && !!e.data.oversize)?.seq ?? -1;
  const turn = events.findLast((e) => e.type === "message.user")?.seq;
  // A file read again shows only at the latest read: an earlier place would show the new contents as the old.
  const last = new Map(events.flatMap((e) => imagesOf(e).map((path) => [path, e.seq] as const)));
  const current = events.flatMap((e) => imagesOf(e).flatMap((path) => (last.get(path) === e.seq ? [e.seq] : [])));
  const dropped = Math.ceil(Math.max(0, current.length - KEPT_IMAGES) / DROPPED_TOGETHER) * DROPPED_TOGETHER;
  const kept = (seq: number) => current.indexOf(seq) >= dropped;
  return (e) => e.seq > oversize && (e.seq > seen || e.seq === turn || kept(e.seq));
}

/** How many images the next request attaches. */
export function attachedImages(events: TaskEvent[]): number {
  const attached = imageRule(events);
  return events.reduce((n, e) => n + (attached(e) ? imagesOf(e).length : 0), 0);
}

export function toMessages(events: TaskEvent[], clock: Clock): ChatMessage[] {
  // An input starts with its event's time, the only clock a model gets. Replies and results go unstamped, or models copy the stamp into replies and read it as part of a file.
  const stamped = (at: number, text: string) => (text ? `[${clock(at)}]\n${text}` : "");
  const ctx = events.findLast((e) => e.type === "context.set");
  const compacted = latestSummary(events);
  const out: ChatMessage[] = ctx ? [{ role: "system", text: ctx.data.system }] : [];
  let from = 0;
  if (compacted) {
    out.push({ role: "user", text: stamped(compacted.at, `Summary of the earlier conversation:\n${compacted.data.summary}`) });
    from = compacted.data.keepFrom ?? compacted.seq + 1;
  }
  const callOf = new Map<string, ToolCall>();
  // Input that lands while a step's calls are still open (a notice to a parked run) waits until their results are in,
  // since chat templates expect results right after the calls.
  const open = new Set<string>();
  let held: ChatMessage[] = [];
  const input = (m: ChatMessage) => (open.size ? held.push(m) : out.push(m));
  const attached = imageRule(events);
  const withImages = (e: TaskEvent, text: string, paths: string[]): ChatMessage =>
    !paths.length
      ? { role: "user", text }
      : attached(e)
        ? { role: "user", text, images: paths.map((path) => ({ name: path.split("/").at(-1)!, path })) }
        : { role: "user", text: [text, ...paths.map(shownImage)].join("\n") };
  // In the order the model read them: input sent while a reply streamed follows it.
  const place = (e: TaskEvent) => (e.type === "message.assistant" ? readUpTo(e) + 0.5 : e.seq);
  for (const e of events.toSorted((a, b) => place(a) - place(b))) {
    if (e.type === "message.assistant") for (const c of e.data.toolCalls) callOf.set(c.callId, c);
    if (e.seq < from) continue;
    if (e.type === "message.user") {
      input(withImages(e, stamped(e.at, e.data.text), (e.data.attachments ?? []).filter(isImageName)));
    } else if (e.type === "context.updated") {
      // A compaction after it put the change in the prefix.
      if (e.seq > (compacted?.seq ?? -1)) input({ role: "user", text: stamped(e.at, `[system] ${e.data.text}`) });
    } else if (e.type === "notice") {
      // A child's notice names its task, so the model can read or continue it by id.
      const tag = e.data.child ? `child /t/${e.data.child.id}` : e.data.source;
      input({ role: "user", text: stamped(e.at, `[${tag}] ${stripHidden(e.data.text)}`) });
    } else if (e.type === "message.assistant") {
      out.push(...held);
      held = [];
      open.clear();
      for (const c of e.data.toolCalls) open.add(c.callId);
      out.push({
        role: "assistant",
        text: e.data.text,
        ...(e.data.thinking ? { thinking: e.seq < (compacted?.seq ?? 0) ? e.data.thinking.slice(-KEPT_THINKING) : e.data.thinking } : {}),
        toolCalls: e.data.toolCalls,
      });
    } else if (e.type === "tool.finished" || (e.type === "tool.gated" && e.data.verdict === "stage")) {
      const call = callOf.get(e.data.callId);
      const text = e.type === "tool.finished" ? stripHidden(e.data.output) : staged(call ?? { tool: "tool", args: {} }, e.data.reason);
      out.push({ role: "tool", callId: e.data.callId, tool: call?.tool ?? "tool", text });
      open.delete(e.data.callId);
      // Tool results cannot carry images everywhere, so an image read follows the step's results as a user message.
      if (e.type === "tool.finished" && e.data.image) input(withImages(e, `[${call?.tool ?? "tool"}] ${e.data.image}`, [e.data.image]));
      if (!open.size) out.push(...held.splice(0));
    } else if (e.type === "action.settled" && e.data.staged && e.data.decision !== "approved") {
      const call = callOf.get(e.data.callId);
      input({
        role: "user",
        text: stamped(e.at, `[system] The staged ${call?.tool ?? "call"} ${e.data.decision === "denied" ? "was discarded by the user" : "expired"} and did not run.`),
      });
    } else if (e.type === "action.applied") {
      const call = callOf.get(e.data.callId);
      input({ role: "user", text: stamped(e.at, `[system] The user applied the staged ${call?.tool ?? "call"}; it ${e.data.ok ? "ran" : "failed"}. Result:\n${stripHidden(e.data.output)}`) });
    }
  }
  out.push(...held);
  return out;
}
