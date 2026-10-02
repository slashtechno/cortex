// Decides whether a text-only turn (no tool calls, finishReason "stop") really ended the work or
// the model stopped mid-task — "Pickett: $80. Two left." is a progress note, not a finish. One
// cheap [classifier]-model call over the last exchange only, never the full history. Any failure
// resolves to "finished": a run that stops early is recoverable by the user; one that keeps
// nudging itself is not. The loop bounds consecutive continues (see [agent].max_auto_continues).
import { z } from "zod";
import { callAuxModelObject } from "../classifier/auxModel.ts";

export const DEFAULT_MAX_AUTO_CONTINUES = 2;
export const CONTINUE_TEXT = "Continue.";

export type AutoContinue = "never" | "chat" | "always";

export function shouldAutoContinue(setting: AutoContinue, trigger: "chat" | "scheduled" | "heartbeat"): boolean {
  return setting === "always" || (setting === "chat" && trigger === "chat");
}

const SYSTEM_PROMPT =
  "You judge whether an assistant working on a task has finished its turn or stopped early. " +
  "The assistant works by calling tools; its latest reply called none. Decide who should act next.\n" +
  "- The assistant should continue if its latest reply announces an immediate next step it meant to take " +
  "itself (\"let me check…\", \"continuing to…\", \"two left\", \"now I'll…\"), or reads as a progress note " +
  "in the middle of a multi-step task it has not completed.\n" +
  "- The user should act next if the reply asks them a question, needs their input or decision, " +
  "presents a final answer or result, or says the task is done or cannot be done.\n" +
  "When unsure, choose the user.";

const RESULT_SCHEMA = z.object({
  next: z.enum(["assistant", "user"]).describe("Who should act next"),
  reason: z.string().describe("One short sentence"),
});

const MAX_CHARS = 2_000;
function clip(text: string): string {
  return text.length <= MAX_CHARS ? text : `…${text.slice(text.length - MAX_CHARS)}`;
}

export async function judgeContinuation(
  lastUserText: string,
  lastAssistantText: string,
  signal?: AbortSignal
): Promise<boolean> {
  if (!lastAssistantText.trim()) return false;
  try {
    const result = await callAuxModelObject(
      SYSTEM_PROMPT,
      `User's latest request:\n${clip(lastUserText)}\n\nAssistant's latest reply:\n${clip(lastAssistantText)}`,
      RESULT_SCHEMA,
      signal
    );
    return result.next === "assistant";
  } catch {
    return false;
  }
}
