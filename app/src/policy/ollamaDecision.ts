// An AI SDK decision model over Ollama's System One endpoint (POST /v1/systemone), so `experimental_decide`
// can ask a local decision model (laya, tev1, nimble, clef), local or on Ollama Cloud yes/no, choice and score questions.
import type { Experimental_DecisionModelV4 } from "@ai-sdk/provider";

type DecisionModel = Experimental_DecisionModelV4;
type Options = Parameters<DecisionModel["doDecide"]>[0];

export function ollamaDecisionModel(modelId: string, opts: { url: string; apiKey?: () => Promise<string>; fetch?: typeof fetch }): DecisionModel {
  const doFetch = opts.fetch ?? fetch;
  return {
    specificationVersion: "v4",
    provider: "ollama",
    modelId,
    supportedQuestionTypes: ["choice", "score", "boolean"],
    async doDecide({ state, questions, abortSignal, headers }: Options) {
      const text = state.map((part) => (part.type === "text" ? part.text : part.type === "json" ? JSON.stringify(part.value) : "")).filter(Boolean).join("\n\n");
      const wire = Object.fromEntries(
        Object.entries(questions).map(([id, q]) => {
          if (q.type === "boolean") {
            return [id, { type: "noul", instructions: q.instructions, criteria: { false: q.criteria?.false ?? "No", true: q.criteria?.true ?? "Yes" } }];
          }
          return [id, { type: q.type, instructions: q.instructions, criteria: q.criteria }];
        })
      );
      const key = await opts.apiKey?.();
      const res = await doFetch(`${opts.url.replace(/\/+$/, "")}/v1/systemone`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(key ? { Authorization: `Bearer ${key}` } : {}), ...(headers as Record<string, string> | undefined) },
        body: JSON.stringify({ model: modelId, state: text, questions: wire }),
        signal: abortSignal,
      });
      if (!res.ok) throw new Error(`Ollama System One returned ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`);
      const body = (await res.json()) as {
        answers: Record<string, { type: string; noul?: number; choice?: string; score?: number; probabilities?: Record<string, number> }>;
        usage?: { input_tokens?: number; output_tokens?: number };
      };
      const answers: Awaited<ReturnType<DecisionModel["doDecide"]>>["answers"] = {};
      for (const id of Object.keys(questions)) {
        const a = body.answers[id];
        if (!a) throw new Error(`Ollama System One did not answer question "${id}"`);
        if (a.type === "noul") answers[id] = { type: "boolean", probability: a.noul ?? NaN };
        else if (a.type === "choice") answers[id] = { type: "choice", choice: a.choice ?? "", probabilities: a.probabilities };
        else answers[id] = { type: "score", score: a.score ?? NaN, probabilities: a.probabilities };
      }
      return {
        answers,
        rounding: { probabilityDecimals: 4, scoreDecimals: 4 },
        usage: { inputTokens: body.usage?.input_tokens, outputTokens: body.usage?.output_tokens },
        warnings: [],
      };
    },
  };
}
