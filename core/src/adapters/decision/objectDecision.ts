// An AI SDK decision model over any chat model's structured output (the model port's `object`), so the reviewer works
// with hosted providers. Answers are yes or no, without probabilities.
import type { Experimental_DecisionModelV4 } from "@ai-sdk/provider";
import { z } from "zod";
import type { ModelProvider } from "../../ports/model.ts";

type DecisionModel = Experimental_DecisionModelV4;
type Options = Parameters<DecisionModel["doDecide"]>[0];
type Answers = Awaited<ReturnType<DecisionModel["doDecide"]>>["answers"];

/** Marks a model whose answers are only yes or no, so a reason never shows a made-up percentage. */
export const YES_NO_PROVIDER = "structured-output";

const SYSTEM = "Judge the proposed call against each question. Answer true when the call does what the question asks about, or when unsure; otherwise false.";

/** A token is never less than a byte, so counting a byte a token never undercounts. */
const BYTES_PER_TOKEN = 1;
/** Room for the chat template around the prompt and for the short JSON reply. */
const FRAME_TOKENS = 256;

/** `window`: the model's context in tokens; a prompt that may not fit is never sent, since some servers cut it silently. */
export function objectDecisionModel(provider: ModelProvider, modelId: string, window: number): DecisionModel {
  return {
    specificationVersion: "v4",
    provider: YES_NO_PROVIDER,
    modelId,
    supportedQuestionTypes: ["boolean"],
    async doDecide({ state, questions, abortSignal }: Options) {
      const ids = Object.keys(questions);
      const text = state
        .map((part) => (part.type === "text" ? part.text : part.type === "json" ? JSON.stringify(part.value) : ""))
        .filter(Boolean)
        .join("\n\n");
      // Some servers ignore the schema, so the prompt names the shape too.
      const asked = ids.map((id) => `${id}: ${questions[id]!.instructions}`).join("\n");
      const prompt = `${text}\n\nQuestions:\n${asked}\n\nReply with one JSON object whose keys are the question ids and whose values are true or false.`;
      const tokens = Math.ceil(Buffer.byteLength(SYSTEM + prompt) / BYTES_PER_TOKEN) + FRAME_TOKENS;
      if (tokens > window) throw new Error(`too long for the ${window.toLocaleString("en-US")} tokens ${modelId} reads`);
      const schema = z.strictObject(Object.fromEntries(ids.map((id) => [id, z.boolean()])));
      const out = await provider.object({ model: modelId, system: SYSTEM, prompt, schema, signal: abortSignal ?? new AbortController().signal });
      const answers: Answers = Object.fromEntries(ids.map((id) => [id, { type: "boolean" as const, probability: out[id] ? 1 : 0 }]));
      return { answers, rounding: { probabilityDecimals: 0, scoreDecimals: 0 }, warnings: [] };
    },
  };
}
