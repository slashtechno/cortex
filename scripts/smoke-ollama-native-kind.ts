// Throwaway smoke test — exercises the real registry.ts/resolveModel code path (not a raw
// fetch like probe-ollama-native-toolcalls.ts) to confirm the new kind="ollama-native"
// dispatch actually produces structured tool calls through the AI SDK's streamText, the same
// call shape run/loop.ts uses. Reads LLM_API_KEY from the real vault via resolveApiKey — never
// printed, only used inside the SDK's own request.
import { resolveModel, buildReasoningProviderOptions } from "../app/src/models/registry.ts";
import { streamText, tool, jsonSchema } from "ai";

const modelId = process.argv[2] ?? "deepseek-v4.1-flash"; // config.toml's actual shipped default
const effort = process.argv[3] ?? "high"; // config.toml's actual shipped reasoning_effort
const { model, kind } = await resolveModel("ollama-cloud", modelId);
console.log("resolved kind:", kind, "model:", modelId, "effort:", effort);

const result = streamText({
  model,
  messages: [{ role: "user", content: "What is 2+2? Use the calc tool." }],
  tools: {
    calc: tool({
      description: "Evaluate a simple arithmetic expression",
      inputSchema: jsonSchema({
        type: "object",
        properties: { expr: { type: "string" } },
        required: ["expr"],
      }),
    }),
  },
  providerOptions: buildReasoningProviderOptions(kind, effort),
});

let sawToolCall = false;
let sawTextLeak = false;
for await (const chunk of result.fullStream) {
  if (chunk.type === "tool-call") {
    sawToolCall = true;
    console.log("tool-call:", chunk.toolName, JSON.stringify(chunk.input));
  }
  if (chunk.type === "text-delta") {
    sawTextLeak = true;
    console.log("text-delta:", JSON.stringify(chunk.text).slice(0, 200));
  }
  if (chunk.type === "error") {
    console.log("ERROR chunk:", chunk.error);
  }
}
console.log("sawToolCall:", sawToolCall, "sawTextLeak:", sawTextLeak);
