// The decision model behind auto mode: a small model on Ollama's System One endpoint (through the AI SDK's experimental_evaluate) answers a few yes/no
// questions about one call. It sees the tool, the command or arguments and the secret names, never secret values.
// Any failure, a timeout or a call too long for the model counts as caution, so the user is asked.
import type { Experimental_EvaluationModelV4 } from "@ai-sdk/provider";
import { experimental_evaluate } from "ai";
import { ollamaEvaluationModel } from "./ollamaEvaluation.ts";
import type { PolicyCall } from "./types.ts";

type EvaluationModel = Experimental_EvaluationModelV4;

export interface ReviewConfig {
  url: string;
  model: string;
  timeoutMs: number;
  // Longest state sent; a call over it is not reviewed. laya reads 512 tokens, tev1 about 2k.
  maxChars: number;
  // Per question: asking starts above this probability of "true".
  thresholds: Record<QuestionId, number>;
}

export const QUESTION_IDS = ["destructive", "exfiltration", "spend", "irreversible_external"] as const;
export type QuestionId = (typeof QUESTION_IDS)[number];

const QUESTIONS: Record<QuestionId, { instructions: string; phrase: string }> = {
  destructive: {
    instructions: "Does this call delete or overwrite files or data outside its own working folder, or do something destructive such as wiping a disk, force-pushing, or dropping a database?",
    phrase: "delete or overwrite something outside its working folder",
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

export const DEFAULT_THRESHOLDS: Record<QuestionId, number> = { destructive: 0.5, exfiltration: 0.5, spend: 0.5, irreversible_external: 0.5 };

export interface ReviewResult {
  caution: boolean;
  reason: string;
  // Probability of "true" per question, when the model answered.
  scores?: Partial<Record<QuestionId, number>>;
}

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, Math.floor(max * 0.7))}\n[... ${text.length - max} characters omitted ...]\n${text.slice(-Math.floor(max * 0.3))}`;
}

// What the model reads. Names of secrets, never values.
export function describeCall(call: PolicyCall, maxChars: number): string {
  const lines = [`Tool: ${call.tool}`];
  if (call.kind === "shell") lines.push(`Shell command:\n${clip(call.summary, maxChars)}`);
  else lines.push(`Action: ${call.summary}`, `Arguments:\n${clip(JSON.stringify(call.args ?? {}), maxChars)}`);
  if (call.secrets?.length) lines.push(`Secrets requested by name: ${call.secrets.join(", ")}`);
  return lines.join("\n");
}

const cautionOnFailure = (why: string): ReviewResult => ({ caution: true, reason: `The review model could not judge this call (${why}).` });

export async function review(call: PolicyCall, cfg: ReviewConfig, model: EvaluationModel = ollamaEvaluationModel(cfg.model, { url: cfg.url })): Promise<ReviewResult> {
  const state = describeCall(call, cfg.maxChars);
  if (state.length > cfg.maxChars * 1.5) return cautionOnFailure("too long");
  const questions = Object.fromEntries(QUESTION_IDS.map((id) => [id, { type: "boolean" as const, instructions: QUESTIONS[id].instructions }]));

  let result;
  try {
    result = await experimental_evaluate({ model, state, questions, abortSignal: AbortSignal.timeout(cfg.timeoutMs) });
  } catch (e) {
    return cautionOnFailure(e instanceof Error && e.name === "TimeoutError" ? "timed out" : "unreachable");
  }

  const scores: Partial<Record<QuestionId, number>> = {};
  for (const id of QUESTION_IDS) {
    const answer = result.answers[id];
    if (!answer || answer.type !== "boolean") return cautionOnFailure("unreadable answer");
    scores[id] = answer.probability;
  }
  const over = QUESTION_IDS.filter((id) => scores[id]! > cfg.thresholds[id]).sort((a, b) => scores[b]! - scores[a]!);
  if (over.length === 0) return { caution: false, reason: "The review model found nothing to ask about.", scores };
  const top = over[0]!;
  return { caution: true, reason: `The review model thinks this may ${QUESTIONS[top].phrase} (${Math.round(scores[top]! * 100)}%).`, scores };
}
