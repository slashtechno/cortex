// Phase 0 gate (see claude-plans/wise-napping-island.md). Throwaway — not part
// of any workspace, not imported by app/exec/web. Confirms Ollama Cloud works
// through AI SDK's OpenAI-compatible provider for BOTH streaming and
// tool-calling before anything else in the rewrite is built on top of it.
//
// Usage: OLLAMA_TOKEN=<token> bun run scripts/smoke-ollama-cloud.ts
// (Deliberately reads a plain env var here, not the vault — this script never
// touches the running app's encrypted vault or CORTEX_VAULT_PASSWORD.)

import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { streamText, tool } from "ai";
import { z } from "zod";

const token = process.env.OLLAMA_TOKEN;
if (!token) {
  console.error("Set OLLAMA_TOKEN (get one from ollama.com) and re-run.");
  process.exit(1);
}

const ollama = createOpenAICompatible({
  name: "ollama-cloud",
  apiKey: token,
  baseURL: "https://ollama.com/v1",
});

const MODEL = process.env.OLLAMA_MODEL ?? "deepseek-v4.1-flash";

async function testStreaming() {
  console.log(`\n--- streaming (${MODEL}) ---`);
  const result = streamText({
    model: ollama(MODEL),
    prompt: "Say 'streaming works' and nothing else.",
  });
  let text = "";
  for await (const delta of result.textStream) {
    process.stdout.write(delta);
    text += delta;
  }
  console.log();
  if (!text.trim()) throw new Error("No text streamed back.");
  return true;
}

async function testToolCalling() {
  console.log(`\n--- tool calling (${MODEL}) ---`);
  const result = streamText({
    model: ollama(MODEL),
    prompt: "What time is it? Use the getTime tool.",
    tools: {
      getTime: tool({
        description: "Get the current time",
        inputSchema: z.object({}),
        execute: async () => ({ time: new Date().toISOString() }),
      }),
    },
    toolChoice: "required",
  });

  let sawToolCall = false;
  for await (const chunk of result.fullStream) {
    if (chunk.type === "tool-call") {
      console.log("tool-call:", chunk.toolName, chunk.input);
      sawToolCall = true;
    }
    if (chunk.type === "tool-result") {
      console.log("tool-result:", chunk.output);
    }
  }
  if (!sawToolCall) throw new Error("Model never emitted a tool-call chunk.");
  return true;
}

async function main() {
  try {
    await testStreaming();
    await testToolCalling();
    console.log("\nPASS — streaming and tool-calling both work via createOpenAICompatible.");
  } catch (err) {
    console.error("\nFAIL —", err instanceof Error ? err.message : err);
    console.error(
      "Named fallback per the plan: try @ai-sdk/openai's createOpenAI({ baseURL, apiKey, compatibility: 'compatible' })."
    );
    process.exit(1);
  }
}

main();
