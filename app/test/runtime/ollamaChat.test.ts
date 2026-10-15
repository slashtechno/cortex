import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isRetryableAssistantError, normalizeContext, type Model } from "@earendil-works/pi-ai";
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
    expect(message.errorMessage).toContain("ended before a terminal response event");
  });

  test("a stop while the request is still pending ends as aborted", async () => {
    const ctl = new AbortController();
    const hang = ((_: unknown, init: RequestInit) =>
      new Promise((_, reject) => init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))))) as unknown as typeof globalThis.fetch;
    const s = ollamaChatApi().streamSimple(model, context, { fetch: hang, signal: ctl.signal } as never);
    setTimeout(() => ctl.abort(), 20);
    expect((await s.result()).stopReason).toBe("aborted");
  });

  test("a stop mid-stream ends as aborted", async () => {
    const ctl = new AbortController();
    const lines = fixture.trim().split("\n");
    const fetch = (async (_: unknown, init: RequestInit) =>
      new Response(
        new ReadableStream({
          async start(c) {
            c.enqueue(new TextEncoder().encode(lines[0] + "\n"));
            init.signal?.addEventListener("abort", () => c.error(new DOMException("aborted", "AbortError")));
            await Bun.sleep(30);
            ctl.abort();
          },
        })
      )) as unknown as typeof globalThis.fetch;
    const s = ollamaChatApi().streamSimple(model, context, { fetch, signal: ctl.signal } as never);
    expect((await s.result()).stopReason).toBe("aborted");
  });

  test("failures are worded so the run's retry classifier retries transient ones only", async () => {
    const msg = async (fetch: typeof globalThis.fetch) => ({ ...(await run(ollamaChatApi(), fetch)).message, role: "assistant" as const });
    const refused = await msg((async () => Promise.reject(Object.assign(new Error("Unable to connect. Is the computer able to access the url?"), { code: "ECONNREFUSED" }))) as never);
    const cut = await msg(serve(JSON.stringify({ message: { role: "assistant", content: "p" }, done: false })).fetch);
    const busy = await msg(serve("busy", 503).fetch);
    const missing = await msg(serve(JSON.stringify({ error: "model not found" }), 404).fetch);
    expect(refused.errorMessage).toStartWith("Ollama connection error: ");
    for (const m of [refused, cut, busy]) expect(isRetryableAssistantError(m as never)).toBe(true);
    expect(isRetryableAssistantError(missing as never)).toBe(false);
  });

  test("a named thinking level is sent where the model lists it, else thinking is a boolean", async () => {
    const levelled = { ...model, thinkingLevelMap: { high: "high" } } as never;
    const a = serve(fixture);
    await ollamaChatApi().streamSimple(levelled, context, { fetch: a.fetch, reasoning: "high" } as never).result();
    expect(a.seen[0]!.body.think).toBe("high");
    const b = serve(fixture);
    await ollamaChatApi().streamSimple({ ...model, reasoning: false }, context, { fetch: b.fetch, reasoning: "high" } as never).result();
    expect("think" in b.seen[0]!.body).toBe(false);
  });

  test("cached prompt tokens are reported as cacheRead and still count toward the total", async () => {
    const done = JSON.stringify({ message: { role: "assistant", content: "hi" }, done: true, done_reason: "stop", prompt_eval_count: 15, prompt_eval_cached_count: 10, eval_count: 2 });
    const { message } = await run(ollamaChatApi(), serve(done).fetch);
    expect(message.usage).toMatchObject({ input: 5, cacheRead: 10, output: 2, totalTokens: 17 });
  });
});
