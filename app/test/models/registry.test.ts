// resolveModel for ollama-native: every request carries the provider's num_ctx, so all roles send identical runner options.
import { afterEach, expect, test } from "bun:test";
import { generateText } from "ai";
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
