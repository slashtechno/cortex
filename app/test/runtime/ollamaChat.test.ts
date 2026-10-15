import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { normalizeContext, type Model } from "@earendil-works/pi-ai";
import { OLLAMA_CHAT_API, ollamaChatApi } from "../../src/runtime/piDurable/ollamaChat.ts";

const model: Model<string> = {
  id: "gemma4:e2b",
  name: "gemma4:e2b",
  api: OLLAMA_CHAT_API,
  provider: "ollama-local",
  baseUrl: "http://ollama.test/api",
  reasoning: true,
  input: ["text"],
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  contextWindow: 32768,
  maxTokens: 4096,
};

const fixture = readFileSync(join(import.meta.dir, "../fixtures/ollama-chat-tool.ndjson"), "utf8");

// A fake server that records the request body and replies with NDJSON.
function serve(body: string, status = 200) {
  const seen: { url: string; body: any; auth: string | null }[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    seen.push({ url: String(url), body: JSON.parse(String(init.body)), auth: new Headers(init.headers).get("authorization") });
    return new Response(body, { status, headers: { "Content-Type": "application/x-ndjson" } });
  }) as unknown as typeof globalThis.fetch;
  return { seen, fetch };
}

const context = normalizeContext({
  systemPrompt: "Be brief.",
  messages: [{ role: "user", content: "Weather in Paris?", timestamp: 0 }],
  tools: [{ name: "get_weather", description: "Get weather", parameters: { type: "object", properties: { city: { type: "string" } }, required: ["city"] } as never }],
});

async function run(api: ReturnType<typeof ollamaChatApi>, fetch: typeof globalThis.fetch, extra: Record<string, unknown> = {}) {
  const s = api.streamSimple(model, context, { fetch, ...extra } as never);
  const events: string[] = [];
  for await (const e of s) events.push(e.type);
  return { events, message: await s.result() };
}

describe("ollama native chat", () => {
  test("streams a recorded thinking and tool-call response", async () => {
    const { seen, fetch } = serve(fixture);
    const { events, message } = await run(ollamaChatApi({ numCtx: 8192 }), fetch, { reasoning: "low" });

    expect(message.stopReason).toBe("toolUse");
    expect(events[0]).toBe("start");
    expect(events.at(-1)).toBe("done");
    expect(message.content.map((c) => c.type)).toEqual(["thinking", "toolCall"]);
    const call = message.content.find((c) => c.type === "toolCall")!;
    expect(call).toMatchObject({ name: "get_weather", arguments: { city: "Paris" } });
    expect(call.type === "toolCall" && call.id).toMatch(/^call_/);
    expect(message.usage).toMatchObject({ input: 66, output: 178, totalTokens: 244 });

    expect(seen[0]!.url).toMatch(/^http:\/\/ollama\.test(:80)?\/api\/chat$/);
    expect(seen[0]!.body).toMatchObject({ model: "gemma4:e2b", stream: true, think: true, options: { num_ctx: 8192 } });
    expect(seen[0]!.body.messages[0]).toEqual({ role: "system", content: "Be brief." });
    expect(seen[0]!.body.tools[0].function.name).toBe("get_weather");
  });

  test("sends no num_ctx, think or sampling unless asked", async () => {
    const { seen, fetch } = serve(JSON.stringify({ message: { role: "assistant", content: "hi" }, done: true, done_reason: "stop" }));
    const { message } = await run(ollamaChatApi(), fetch);
    expect(message.stopReason).toBe("stop");
    expect(message.content).toEqual([{ type: "text", text: "hi" }]);
    expect(seen[0]!.body.think).toBeUndefined();
    expect(seen[0]!.body.options).toEqual({});
  });

  test("turns thinking off only when asked, and sends the key as a bearer token", async () => {
    const { seen, fetch } = serve(JSON.stringify({ message: { role: "assistant", content: "ok" }, done: true, done_reason: "stop" }));
    await run(ollamaChatApi(), fetch, { reasoning: "off", apiKey: "k" });
    expect(seen[0]!.body.think).toBe(false);
    expect(seen[0]!.auth).toBe("Bearer k");
  });

  test("replays tool calls and results in the history", async () => {
    const { seen, fetch } = serve(JSON.stringify({ message: { role: "assistant", content: "Sunny." }, done: true, done_reason: "stop" }));
    const ctx = normalizeContext({
      messages: [
        { role: "user", content: "Weather?", timestamp: 0 },
        { role: "assistant", content: [{ type: "toolCall", id: "c1", name: "get_weather", arguments: { city: "Paris" } }], api: OLLAMA_CHAT_API, provider: "ollama-local", model: "m", usage: {} as never, stopReason: "toolUse", timestamp: 0 },
        { role: "toolResult", toolCallId: "c1", toolName: "get_weather", content: [{ type: "text", text: "22C" }], isError: false, timestamp: 0 },
      ],
    });
    const s = ollamaChatApi().streamSimple(model, ctx, { fetch } as never);
    await s.result();
    const sent = seen[0]!.body.messages;
    expect(sent[1].tool_calls).toEqual([{ function: { name: "get_weather", arguments: { city: "Paris" } } }]);
    expect(sent[2]).toEqual({ role: "tool", tool_name: "get_weather", content: "22C" });
  });

  test("a failed request ends as an error with the status", async () => {
    const { fetch } = serve(JSON.stringify({ error: 'model "nope" not found' }), 404);
    const { events, message } = await run(ollamaChatApi(), fetch);
    expect(events.at(-1)).toBe("error");
    expect(message.stopReason).toBe("error");
    expect(message.errorMessage).toContain("404");
    expect(message.errorMessage).toContain("not found");
  });

  test("a stream cut before done is an error, not a silent stop", async () => {
    const { fetch } = serve(JSON.stringify({ message: { role: "assistant", content: "par" }, done: false }));
    const { message } = await run(ollamaChatApi(), fetch);
    expect(message.stopReason).toBe("error");
    expect(message.errorMessage).toContain("done");
  });
});
