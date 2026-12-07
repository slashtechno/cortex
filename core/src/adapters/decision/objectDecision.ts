// An AI SDK decision model over any chat model's structured output (the model port's `object`), so the reviewer works
// with hosted providers. Answers are yes or no, without probabilities.
import type { Experimental_DecisionModelV4 } from "@ai-sdk/provider";
import type { ModelProvider } from "../../ports/model.ts";

type DecisionModel = Experimental_DecisionModelV4;
type Options = Parameters<DecisionModel["doDecide"]>[0];
type Answers = Awaited<ReturnType<DecisionModel["doDecide"]>>["answers"];

/** Marks a model whose answers are only yes or no, so a reason never shows a made-up percentage. */
export const YES_NO_PROVIDER = "structured-output";

const SYSTEM = "Judge the proposed call against each question. Answer true when the call does what the question asks about, or when unsure; otherwise false.";

export function objectDecisionModel(provider: ModelProvider, modelId: string): DecisionModel {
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
      const schema = { type: "object", properties: Object.fromEntries(ids.map((id) => [id, { type: "boolean" }])), required: ids, additionalProperties: false };
      const out = await provider.object({ model: modelId, system: SYSTEM, prompt, schema, signal: abortSignal ?? new AbortController().signal });
      if (!out || typeof out !== "object" || Array.isArray(out)) throw new Error("the answer was not a JSON object");
      const answers: Answers = {};
      for (const id of ids) {
        const a = (out as Record<string, unknown>)[id];
        if (typeof a !== "boolean") throw new Error(`no yes or no for "${id}"`);
        answers[id] = { type: "boolean", probability: a ? 1 : 0 };
      }
      return { answers, rounding: { probabilityDecimals: 0, scoreDecimals: 0 }, warnings: [] };
    },
  };
}
