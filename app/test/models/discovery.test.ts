// Regression for the Ollama-local context-window blind spot: models.dev never catalogs a
// locally-run model, so getModelCapabilities() used to return contextLength: null for every one
// of them — which messages.ts treats as "skip all budget/trimming", not an error. Confirmed live
// against a real instance: lfm2.5:latest ran with a measured 16,384-token window against an
// 85-tool manifest with zero protection. discovery.ts now falls back to Ollama's own /api/ps
// (preferred — the actually-loaded runtime window) and /api/show (architectural max, used only
// when the model isn't currently loaded) for providers configured as kind: "ollama-native".
//
// Tests ollamaNativeContextLength() directly (only mocking global fetch, restored in afterEach)
// rather than going through getModelCapabilities()'s loadConfig() call — mock.module() isn't
// file-scoped in Bun, so mocking config/load.ts here previously leaked into every other test file
// in the same run and broke 36 unrelated tests that need the real provider config (confirmed by
// re-running the suite with this file removed: only 2 pre-existing live-model flakes remained).
import { afterEach, expect, test } from "bun:test";
import { ollamaNativeContextLength } from "../src/models/discovery.ts";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function mockFetch(handlers: { ps?: unknown; show?: unknown; psOk?: boolean; showOk?: boolean }) {
  globalThis.fetch = (async (url: string | URL) => {
    const href = url.toString();
    if (href.endsWith("/ps")) {
      return new Response(JSON.stringify(handlers.ps ?? { models: [] }), { status: handlers.psOk === false ? 500 : 200 });
    }
    if (href.endsWith("/show")) {
      return new Response(JSON.stringify(handlers.show ?? {}), { status: handlers.showOk === false ? 500 : 200 });
    }
    throw new Error(`unexpected fetch: ${href}`);
  }) as typeof fetch;
}

test("prefers /api/ps's runtime context_length over /api/show's architectural max when the model is loaded", async () => {
  mockFetch({
    ps: { models: [{ model: "lfm2.5:latest", context_length: 16384 }] },
    show: { model_info: { "lfm2moe.context_length": 128000 } },
  });
  expect(await ollamaNativeContextLength("http://ollama.test/api", "lfm2.5:latest")).toBe(16384);
});

test("falls back to /api/show's architectural max when the model isn't currently loaded", async () => {
  mockFetch({ ps: { models: [] }, show: { model_info: { "llama.context_length": 128000 } } });
  expect(await ollamaNativeContextLength("http://ollama.test/api", "some-other-model:latest")).toBe(128000);
});

test("extracts the context_length key generically regardless of model-family prefix", async () => {
  mockFetch({ ps: { models: [] }, show: { model_info: { "qwen2.context_length": 32768 } } });
  expect(await ollamaNativeContextLength("http://ollama.test/api", "qwen-thing")).toBe(32768);
});

test("ignores an /api/ps entry for a different loaded model", async () => {
  mockFetch({
    ps: { models: [{ model: "other-model:latest", context_length: 8192 }] },
    show: { model_info: { "llama.context_length": 128000 } },
  });
  expect(await ollamaNativeContextLength("http://ollama.test/api", "lfm2.5:latest")).toBe(128000);
});

test("returns null (not a crash) when both Ollama endpoints fail", async () => {
  mockFetch({ psOk: false, showOk: false });
  expect(await ollamaNativeContextLength("http://ollama.test/api", "unreachable-model")).toBeNull();
});
