// resolveModel for ollama-native: every request carries the provider's num_ctx, so all roles send identical runner options.
import { afterEach, expect, test } from "bun:test";
import { generateText, streamText } from "ai";
import { useFetchStub } from "../helpers/stubFetch.ts";

const { updateConfigOverride, deleteConfigOverrideKey } = await import("../../src/config/load.ts");
const { resolveModel } = await import("../../src/models/registry.ts");

const stub = useFetchStub();
const ID = "test_registry_ollama";
afterEach(() => deleteConfigOverrideKey("providers", ID));

async function requestBody(config: Record<string, unknown>, reasoningEffort?: string) {
  await updateConfigOverride({ providers: { [ID]: { base_url: "http://ollama.test/api", kind: "ollama-native", ...config } } });
  let sent: any;
  stub([
    [
      "/api/chat",
      (_url, init) => {
        sent = JSON.parse(String(init?.body));
        return new Response(
          JSON.stringify({ model: "m", created_at: "2026-01-01T00:00:00Z", message: { role: "assistant", content: "ok" }, done: true, done_reason: "stop" }),
          { headers: { "Content-Type": "application/json" } }
        );
      },
    ],
  ]);
  const { model } = await resolveModel(ID, "m", reasoningEffort);
  await generateText({
    model,
    prompt: "hi",
    ...(reasoningEffort ? { providerOptions: { ollama: { think: true } } } : {}),
  });
  return sent;
}

test("context_length is sent as options.num_ctx on every request", async () => {
  expect((await requestBody({ context_length: 16384 })).options.num_ctx).toBe(16384);
});

test("no context_length leaves Ollama's own default, and no api_key_secret sends no Authorization header", async () => {
  await updateConfigOverride({ providers: { [ID]: { base_url: "http://ollama.test/api", kind: "ollama-native" } } });
  let headers: Headers | undefined;
  let body: any;
  stub([
    [
      "/api/chat",
      (_url, init) => {
        headers = new Headers(init?.headers);
        body = JSON.parse(String(init?.body));
        return new Response(JSON.stringify({ model: "m", created_at: "2026-01-01T00:00:00Z", message: { role: "assistant", content: "ok" }, done: true }), {
          headers: { "Content-Type": "application/json" },
        });
      },
    ],
  ]);
  const { model } = await resolveModel(ID, "m");
  await generateText({ model, prompt: "hi" });
  expect(body.options?.num_ctx).toBeUndefined();
  expect(headers?.get("authorization")).toBeNull();
});

test("the reasoning level and num_ctx are both applied to one request", async () => {
  const body = await requestBody({ context_length: 8192 }, "low");
  expect(body.options.num_ctx).toBe(8192);
  expect(body.think).toBe("low");
});

const ndjson = (chunks: object[]) =>
  new Response(chunks.map((c) => JSON.stringify(c)).join("\n") + "\n", { headers: { "Content-Type": "application/x-ndjson" } });
const piece = (content: string, done = false) => ({
  model: "m",
  created_at: "2026-01-01T00:00:00Z",
  message: { role: "assistant", content },
  done,
  ...(done ? { done_reason: "stop" } : {}),
});

test("<think> text an Ollama model writes into its reply moves to the reasoning channel, streamed or not", async () => {
  await updateConfigOverride({ providers: { [ID]: { base_url: "http://ollama.test/api", kind: "ollama-native" } } });
  const { model } = await resolveModel(ID, "m");

  stub([["/api/chat", () => new Response(JSON.stringify(piece("<think>17*23 = 391</think>391", true)), { headers: { "Content-Type": "application/json" } })]]);
  const whole = await generateText({ model, prompt: "hi" });
  expect(whole.text).toBe("391");
  expect(whole.reasoningText).toContain("17*23 = 391");

  // Tag split across chunks, as a real stream delivers it.
  stub([["/api/chat", () => ndjson([piece("<thi"), piece("nk>step one"), piece("</th"), piece("ink>Answer: "), piece("391"), piece("", true)])]]);
  const streamed = streamText({ model, prompt: "hi" });
  let text = "";
  let reasoning = "";
  for await (const part of streamed.fullStream) {
    if (part.type === "text-delta") text += part.text;
    if (part.type === "reasoning-delta") reasoning += part.text;
  }
  expect(text.trim()).toBe("Answer: 391");
  expect(reasoning).toContain("step one");
  expect(text).not.toContain("think");
});

test("a reply with no tags passes through untouched", async () => {
  await updateConfigOverride({ providers: { [ID]: { base_url: "http://ollama.test/api", kind: "ollama-native" } } });
  const { model } = await resolveModel(ID, "m");
  stub([["/api/chat", () => ndjson([piece("plain "), piece("answer"), piece("", true)])]]);
  const out = streamText({ model, prompt: "hi" });
  let text = "";
  for await (const part of out.fullStream) if (part.type === "text-delta") text += part.text;
  expect(text).toBe("plain answer");
});

test("the same extraction applies to an OpenAI-compatible server that writes <think> into its reply", async () => {
  await updateConfigOverride({ providers: { [ID]: { base_url: "http://llama.test/v1" } } });
  const { model } = await resolveModel(ID, "gguf");
  stub([
    [
      "/chat/completions",
      () =>
        new Response(
          JSON.stringify({
            id: "x",
            created: 1,
            model: "gguf",
            choices: [{ index: 0, message: { role: "assistant", content: "<think>weighing it</think>Yes." }, finish_reason: "stop" }],
            usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
          }),
          { headers: { "Content-Type": "application/json" } }
        ),
    ],
  ]);
  const out = await generateText({ model, prompt: "hi" });
  expect(out.text).toBe("Yes.");
  expect(out.reasoningText).toContain("weighing it");
});
