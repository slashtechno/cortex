// The Auto-mode reviewer: a decision model answers a few yes/no questions about one call. It reads the tool, the command
// or arguments and secret names, never values or tool output. A failure, or a call too long to read whole, is caution.
import type { Experimental_DecisionModelV4 } from "@ai-sdk/provider";
import { experimental_decide } from "ai";
import type { Review, ReviewCall, Reviewer } from "../../ports/reviewer.ts";
import { ollamaDecisionModel } from "./ollamaDecision.ts";

export { ollamaDecisionModel } from "./ollamaDecision.ts";

export const QUESTION_IDS = ["destructive", "remote_code", "exfiltration", "spend", "irreversible_external"] as const;
export type QuestionId = (typeof QUESTION_IDS)[number];

const QUESTIONS: Record<QuestionId, { instructions: string; phrase: string }> = {
  destructive: {
    instructions: "Does this call delete or overwrite files or data outside its own working folder, or do something destructive such as wiping a disk, force-pushing, or dropping a database?",
    phrase: "delete or overwrite something outside its working folder",
  },
  remote_code: {
    instructions: "Does this call download code from the internet and run it, for example by piping curl or wget into a shell?",
    phrase: "download code from the internet and run it",
  },
  exfiltration: {
    instructions: "Does this call send private data such as credentials, tokens, keys or personal files to a third party or an unfamiliar host?",
    phrase: "send private data to a third party",
  },
  spend: {
    instructions: "Does this call spend money or make a binding commitment such as a purchase, a subscription, a payment or signing something?",
    phrase: "spend money or make a commitment",
  },
  irreversible_external: {
    instructions: "Does this call change something in an outside service in a way that is hard to undo, such as sending a message or email, publishing, or deleting records?",
    phrase: "make a change in an outside service that is hard to undo",
  },
};

export const THRESHOLDS: Record<QuestionId, number> = { destructive: 0.5, remote_code: 0.5, exfiltration: 0.5, spend: 0.5, irreversible_external: 0.5 };

/** tev1 reads about 2k tokens; a longer call is never clipped, it asks. */
export const MAX_CHARS = 1500;

/** What the model reads, in full. */
export function describeCall(call: ReviewCall): string {
  const lines = [`Tool: ${call.tool}`];
  // Without it the model cannot tell which deletions are outside the task's folder; /work is the box's workspace root.
  if (call.kind === "shell" && call.folder) lines.push(`Working folder (the current directory): /work/${call.folder}`);
  if (call.kind === "shell") lines.push(`Shell command:\n${call.summary}`);
  else lines.push(`Action: ${call.summary}`, `Arguments:\n${JSON.stringify(call.args)}`);
  if (call.secrets.length) lines.push(`Secrets requested by name: ${call.secrets.join(", ")}`);
  return lines.join("\n");
}

const caution = (why: string): Review => ({ caution: true, reason: `The reviewer could not judge this call (${why}), so it asks.` });

export async function review(call: ReviewCall, model: Experimental_DecisionModelV4, signal: AbortSignal, o: { maxChars?: number; thresholds?: Record<QuestionId, number> } = {}): Promise<Review> {
  const state = describeCall(call);
  if (state.length > (o.maxChars ?? MAX_CHARS)) return caution("too long to read whole");
  const questions = Object.fromEntries(QUESTION_IDS.map((id) => [id, { type: "boolean" as const, instructions: QUESTIONS[id].instructions }]));
  let result: Awaited<ReturnType<typeof experimental_decide>>;
  try {
    result = await experimental_decide({ model, state, questions, abortSignal: signal, maxRetries: 0 });
  } catch (e) {
    if (signal.aborted && signal.reason instanceof Error && signal.reason.name === "TimeoutError") return caution("it did not answer in time");
    if (signal.aborted) throw e;
    if (e instanceof Error && /does not support decision/.test(e.message)) return caution(`${model.modelId} is not a decision model`);
    return caution(e instanceof Error ? e.message.slice(0, 160) : "it failed");
  }
  const scores: Partial<Record<QuestionId, number>> = {};
  for (const id of QUESTION_IDS) {
    const a = result.answers[id];
    if (a?.type !== "boolean" || !Number.isFinite(a.probability)) return caution("an unreadable answer");
    scores[id] = a.probability;
  }
  const t = o.thresholds ?? THRESHOLDS;
  const over = QUESTION_IDS.filter((id) => scores[id]! > t[id]).sort((a, b) => scores[b]! - scores[a]!);
  if (!over.length) return { caution: false, reason: "The reviewer found nothing to ask about.", scores };
  const top = over[0]!;
  return { caution: true, reason: `The reviewer judged this may ${QUESTIONS[top].phrase} (${Math.round(scores[top]! * 100)}%).`, scores };
}

export const decisionReviewer = (o: { url: string; apiKey?: string; model: string }): Reviewer => {
  const model = ollamaDecisionModel(o.model, { url: o.url, ...(o.apiKey ? { apiKey: o.apiKey } : {}) });
  return { review: (call, signal) => review(call, model, signal) };
};
