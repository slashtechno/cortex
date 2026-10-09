// An AI SDK evaluation model over Ollama's System One endpoint (POST /v1/systemone), so `experimental_evaluate`
// can ask a local decision model (laya, tev1, nimble, clef) yes/no, choice and score questions.
import type { Experimental_EvaluationModelV4 } from "@ai-sdk/provider";

type EvaluationModel = Experimental_EvaluationModelV4;
type Options = Parameters<EvaluationModel["doEvaluate"]>[0];

export function ollamaEvaluationModel(modelId: string, opts: { url: string; fetch?: typeof fetch }): EvaluationModel {
  const doFetch = opts.fetch ?? fetch;
  return {
    specificationVersion: "v4",
    provider: "ollama",
    modelId,
    supportedQuestionTypes: ["choice", "score", "boolean"],
    async doEvaluate({ state, questions, abortSignal, headers }: Options) {
      const wire = Object.fromEntries(
        Object.entries(questions).map(([id, q]) => {
          if (q.type === "boolean") {
            return [id, { type: "noul", instructions: q.instructions, criteria: { false: q.criteria?.false ?? "No", true: q.criteria?.true ?? "Yes" } }];
          }
          return [id, { type: q.type, instructions: q.instructions, criteria: q.criteria }];
        })
      );
      const res = await doFetch(`${opts.url.replace(/\/+$/, "")}/v1/systemone`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(headers as Record<string, string> | undefined) },
        body: JSON.stringify({ model: modelId, state, questions: wire }),
        signal: abortSignal,
      });
      if (!res.ok) throw new Error(`Ollama System One returned ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`);
      const body = (await res.json()) as {
        answers: Record<string, { type: string; noul?: number; choice?: string; score?: number; probabilities?: Record<string, number> }>;
        usage?: { input_tokens?: number; output_tokens?: number };
      };
      const answers: Awaited<ReturnType<EvaluationModel["doEvaluate"]>>["answers"] = {};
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
