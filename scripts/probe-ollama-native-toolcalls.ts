// Throwaway probe — NOT part of any workspace, not imported by app/exec/web.
// Answers one question: does Ollama's NATIVE /api/chat endpoint (not the
// OpenAI-compatible /v1 shim) return structured message.tool_calls for
// minimax-m2.7, or does the model's native <minimax:tool_call> XML leak into
// message.content instead? Raw fetch, no AI SDK, so nothing hides the wire
// format.
//
// Usage: OLLAMA_TOKEN=<token> bun run scripts/probe-ollama-native-toolcalls.ts
// (Deliberately reads a plain env var, not the vault.)

const token = process.env.OLLAMA_TOKEN;
if (!token) {
  console.error("Set OLLAMA_TOKEN (get one from ollama.com) and re-run.");
  process.exit(1);
}

const MODELS = (process.env.OLLAMA_MODELS ?? "minimax-m2.7,deepseek-v4.1-flash,qwen3-coder:480b-cloud").split(",");

async function probe(model: string) {
  console.log(`\n=== ${model} ===`);
  const res = await fetch("https://ollama.com/api/chat", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      model,
      stream: false,
      messages: [{ role: "user", content: "What time is it? Use the get_time tool." }],
      tools: [
        {
          type: "function",
          function: {
            name: "get_time",
            description: "Get the current time",
            parameters: { type: "object", properties: {}, required: [] },
          },
        },
      ],
    }),
  });

  if (!res.ok) {
    console.error(`HTTP ${res.status}:`, await res.text());
    return;
  }

  const json = await res.json();
  const message = json.message ?? {};
  console.log("message.tool_calls:", JSON.stringify(message.tool_calls ?? null));
  console.log("message.content:", JSON.stringify(message.content ?? "").slice(0, 500));
  console.log("done_reason:", json.done_reason);

  if (Array.isArray(message.tool_calls) && message.tool_calls.length > 0) {
    console.log(`--> ${model}: structured tool_calls PRESENT (native parsing works)`);
  } else if (typeof message.content === "string" && message.content.includes("tool_call")) {
    console.log(`--> ${model}: tool-call syntax leaked into content as TEXT (native parsing broken for this model)`);
  } else {
    console.log(`--> ${model}: no tool call at all — inconclusive, inspect raw output above`);
  }
}

async function main() {
  for (const model of MODELS) {
    try {
      await probe(model.trim());
    } catch (err) {
      console.error(`${model}: request failed —`, err instanceof Error ? err.message : err);
    }
  }
}

main();
