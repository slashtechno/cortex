// Renders a task's log into model messages: the latest context.set is the prefix, and later events append to it.
import { estimateTokens, stripHidden, type SkillInfo, type TaskEvent, type ToolCall, type ToolDef } from "@cortex/shared";
import type { ChatMessage } from "../ports/model.ts";
import { staged } from "../gate/index.ts";
import { IMAGE_TOKENS, isImageName } from "../tools/image.ts";

export const SYSTEM_TEXT = [
  "Cortex works for one person: it answers, researches and carries out the tasks they ask for, with its tools.",
  "The tools act on a Linux machine of Cortex's own, where programs and web servers run. A file linked in a reply, such as [notes](notes.md), opens beside the task.",
  "Write plainly and briefly. Use Markdown. Write math between $ and $.",
].join("\n");

/** The system text: what Cortex is, when and where the task started, then the notes and skills this task loads. Skills are read from their files on demand. */
export function systemText(o: { notes: string; skills: SkillInfo[]; started?: string; project?: string; folder?: string }): string {
  // The start, not "now": the prefix is frozen, and this stays true however long the task lives. A move says the new folder in a notice.
  const where = [o.started && `This task started on ${o.started}`, o.project && `in the project ${o.project}`].filter(Boolean).join(", ");
  const lines = [SYSTEM_TEXT, where && `${where}.`, o.folder && `Its working folder is ${o.folder}/.`].filter(Boolean);
  const parts = [lines.join("\n")];
  if (o.notes) parts.push(o.notes);
  // A task's folder is projects/<project>/<task>, three levels below the workspace root.
  if (o.skills.length)
    parts.push(
      [
        "Skills: written instructions for recurring work. Read a skill's file before following it.",
        ...o.skills.map((s) => `- ${s.name}: ${s.description || "(no description)"} (../../../skills/${s.name}/SKILL.md)`),
      ].join("\n"),
    );
  return parts.join("\n\n");
}

/** A rough token count of messages, their images and the tools offered with them. */
export const messagesTokens = (messages: ChatMessage[], tools: ToolDef[] = []) =>
  estimateTokens(messages.map((m) => (m.role === "assistant" && m.toolCalls.length ? m.text + JSON.stringify(m.toolCalls) : m.text)).join("")) +
  messages.reduce((n, m) => n + (m.role === "user" ? (m.images?.length ?? 0) * IMAGE_TOKENS : 0), 0) +
  (tools.length ? estimateTokens(JSON.stringify(tools)) : 0);

// The latest context.set gives the system text. One carrying a summary replaces everything before its `keepFrom`.
// Everything not typed by the user loses invisible characters here, the one place the log becomes model input.
// Images are named by path only; `withImages` reads them in before a request is sent.
/** Input arriving this long after the event before it says when it arrived, so a task that resumes days later knows. */
export const STAMP_GAP_MS = 60 * 60_000;

/** `clock`: a time on the user's clock; with it, input after a long gap is stamped from its own event, so the text never changes. */
export function toMessages(events: TaskEvent[], clock?: (at: number) => string): ChatMessage[] {
  const ctx = events.findLast((e) => e.type === "context.set");
  const compacted = events.findLast((e) => e.type === "context.set" && !!e.data.summary);
  const out: ChatMessage[] = ctx?.type === "context.set" ? [{ role: "system", text: ctx.data.system }] : [];
  let from = 0;
  if (compacted?.type === "context.set") {
    out.push({ role: "user", text: `Summary of the earlier conversation:\n${compacted.data.summary}` });
    from = compacted.data.keepFrom ?? compacted.seq + 1;
  }
  const callOf = new Map<string, ToolCall>();
  // Input that lands while a step's calls are still open (a notice to a parked run) waits until their results are in,
  // since chat templates expect results right after the calls.
  const open = new Set<string>();
  let held: ChatMessage[] = [];
  const input = (m: ChatMessage) => (open.size ? held.push(m) : out.push(m));
  let last: number | null = null;
  for (const e of events) {
    const gap = last !== null && e.at - last >= STAMP_GAP_MS;
    last = e.at;
    const stamp = clock && gap ? `[${clock(e.at)}]\n` : "";
    if (e.type === "message.assistant") for (const c of e.data.toolCalls) callOf.set(c.callId, c);
    if (e.seq < from) continue;
    if (e.type === "message.user") {
      const images = (e.data.attachments ?? []).filter(isImageName).map((name) => ({ name, path: name }));
      input({ role: "user", text: stamp + e.data.text, ...(images.length ? { images } : {}) });
    } else if (e.type === "notice") input({ role: "user", text: `${stamp}[${e.data.schedule?.kind ?? e.data.source}] ${stripHidden(e.data.text)}` });
    else if (e.type === "message.assistant") {
      out.push(...held);
      held = [];
      open.clear();
      for (const c of e.data.toolCalls) open.add(c.callId);
      out.push({ role: "assistant", text: e.data.text, toolCalls: e.data.toolCalls });
    } else if (e.type === "tool.finished" || (e.type === "tool.gated" && e.data.verdict === "stage")) {
      const call = callOf.get(e.data.callId);
      const text = e.type === "tool.finished" ? stripHidden(e.data.output) : staged(call ?? { tool: "tool", args: {} }, e.data.reason);
      out.push({ role: "tool", callId: e.data.callId, tool: call?.tool ?? "tool", text });
      open.delete(e.data.callId);
      // Tool results cannot carry images everywhere, so an image read follows the step's results as a user message.
      if (e.type === "tool.finished" && e.data.image)
        input({ role: "user", text: `[${call?.tool ?? "tool"}] ${e.data.image}`, images: [{ name: e.data.image.split("/").at(-1)!, path: e.data.image }] });
      if (!open.size) out.push(...held.splice(0));
    } else if (e.type === "action.settled" && e.data.staged && e.data.decision !== "approved") {
      const call = callOf.get(e.data.callId);
      input({ role: "user", text: `[system] The staged ${call?.tool ?? "call"} ${e.data.decision === "denied" ? "was discarded by the user" : "expired"} and did not run.` });
    } else if (e.type === "action.applied") {
      const call = callOf.get(e.data.callId);
      input({ role: "user", text: `[system] The user applied the staged ${call?.tool ?? "call"}; it ${e.data.ok ? "ran" : "failed"}. Result:\n${stripHidden(e.data.output)}` });
    }
  }
  out.push(...held);
  return out;
}
