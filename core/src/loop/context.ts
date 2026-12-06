// Renders a task's log into model messages: the latest context.set is the prefix, and later events append to it.
import { estimateTokens, type SkillInfo, type TaskEvent, type ToolCall, type ToolDef } from "@cortex/shared";
import type { ChatMessage } from "../ports/model.ts";
import { staged } from "../gate/index.ts";

export const SYSTEM_TEXT = [
  "Cortex is a tool that works for one person: it answers, researches and carries out tasks they ask for.",
  "Write plainly and briefly. Use Markdown. Write math between $ and $.",
].join("\n");

const UPDATES_TEXT = [
  "This run works for the Updates thread, and nobody is watching it.",
  "Use post to tell the user something: one short post per wake that has something worth saying, with that wake's id. Post nothing for a wake with nothing to say.",
  "Commands, file changes and connection writes are staged for the user to apply later; draft them anyway when the wake asks for it.",
].join("\n");

/** The system text: what Cortex is, then the notes and skills this task loads. Skills are read from their files on demand. */
export function systemText(o: { notes: string; skills: SkillInfo[]; updates: boolean }): string {
  const parts = [SYSTEM_TEXT];
  if (o.updates) parts.push(UPDATES_TEXT);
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

const POSTS = 5;
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

/**
 * An Updates run's one message: the wakes due since the last run, their surfaced items, and the last few posts.
 * The thread itself is never replayed.
 */
export function updatesPrompt(events: TaskEvent[]): string {
  const lastEnd = events.findLast((e) => e.type === "run.finished")?.seq ?? 0;
  const due: string[] = [];
  for (const e of events) {
    if (e.seq <= lastEnd) continue;
    if (e.type === "message.user") due.push(`- The user wrote: ${e.data.text}`);
    if (e.type !== "notice") continue;
    const w = e.data.wake;
    if (!w) {
      due.push(`- [${e.data.source}] ${e.data.text}`);
      continue;
    }
    due.push(`- ${w.kind} "${w.title}" (wake ${w.id})${w.instruction ? `: ${w.instruction}` : ""}`);
    if (w.filter) due.push(`  Filter: ${w.filter}`);
    for (const it of w.items ?? []) due.push(`  - New item: ${clip(it.text, 1500)}${it.reason ? `\n    Why it surfaced: ${it.reason}` : ""}`);
  }
  const posts = events.filter((e) => e.type === "post").slice(-POSTS);
  const recent = posts.map((e) => (e.type === "post" ? `- ${e.data.label} · ${e.data.title}: ${clip(e.data.text.replace(/\s+/g, " "), 280)}` : ""));
  return [`Due now:\n${due.length ? due.join("\n") : "- Nothing."}`, `Recent posts:\n${recent.length ? recent.join("\n") : "- None yet."}`].join("\n\n");
}

/** A rough token count of messages and the tools offered with them. */
export const messagesTokens = (messages: ChatMessage[], tools: ToolDef[] = []) =>
  estimateTokens(messages.map((m) => (m.role === "assistant" && m.toolCalls.length ? m.text + JSON.stringify(m.toolCalls) : m.text)).join("")) +
  (tools.length ? estimateTokens(JSON.stringify(tools)) : 0);

// The latest context.set gives the system text. One carrying a summary replaces everything before its `keepFrom`.
export function toMessages(events: TaskEvent[]): ChatMessage[] {
  const ctx = events.findLast((e) => e.type === "context.set");
  const compacted = events.findLast((e) => e.type === "context.set" && !!e.data.summary);
  const out: ChatMessage[] = ctx?.type === "context.set" ? [{ role: "system", text: ctx.data.system }] : [];
  let from = 0;
  // A fresh context (an Updates run) starts at its own prompt; nothing before it is sent.
  if (ctx?.type === "context.set" && ctx.data.prompt !== undefined) {
    out.push({ role: "user", text: ctx.data.prompt });
    from = ctx.seq + 1;
  } else if (compacted?.type === "context.set") {
    out.push({ role: "user", text: `Summary of the earlier conversation:\n${compacted.data.summary}` });
    from = compacted.data.keepFrom ?? compacted.seq + 1;
  }
  const callOf = new Map<string, ToolCall>();
  // Input that lands while a step's calls are still open (a notice to a parked run) waits until their results are in,
  // since chat templates expect results right after the calls.
  const open = new Set<string>();
  let held: ChatMessage[] = [];
  const input = (m: ChatMessage) => (open.size ? held.push(m) : out.push(m));
  for (const e of events) {
    if (e.type === "message.assistant") for (const c of e.data.toolCalls) callOf.set(c.callId, c);
    if (e.seq < from) continue;
    if (e.type === "message.user") input({ role: "user", text: e.data.text });
    else if (e.type === "notice") input({ role: "user", text: `[${e.data.source}] ${e.data.text}` });
    else if (e.type === "message.assistant") {
      out.push(...held);
      held = [];
      open.clear();
      for (const c of e.data.toolCalls) open.add(c.callId);
      out.push({ role: "assistant", text: e.data.text, toolCalls: e.data.toolCalls });
    } else if (e.type === "tool.finished" || (e.type === "tool.gated" && e.data.verdict === "stage")) {
      const call = callOf.get(e.data.callId);
      const text = e.type === "tool.finished" ? e.data.output : staged(call ?? { tool: "tool", args: {} }, e.data.reason);
      out.push({ role: "tool", callId: e.data.callId, tool: call?.tool ?? "tool", text });
      open.delete(e.data.callId);
      if (!open.size) out.push(...held.splice(0));
    } else if (e.type === "action.settled" && e.data.staged && e.data.decision !== "approved") {
      const call = callOf.get(e.data.callId);
      input({ role: "user", text: `[system] The staged ${call?.tool ?? "call"} ${e.data.decision === "denied" ? "was discarded by the user" : "expired"} and did not run.` });
    } else if (e.type === "action.applied") {
      const call = callOf.get(e.data.callId);
      input({ role: "user", text: `[system] The user applied the staged ${call?.tool ?? "call"}; it ${e.data.ok ? "ran" : "failed"}. Result:\n${e.data.output}` });
    }
  }
  out.push(...held);
  return out;
}
