// Regression for a real bug caught live: getModelCapabilities() caches its result forever within
// the process (capabilitiesCache has no TTL/invalidation trigger besides an explicit provider
// edit). For an ollama-native provider, the very first lookup can happen before the model is
// actually loaded — /api/ps reports nothing yet, so ollamaNativeContextLength() falls through to
// /api/show's ARCHITECTURAL max, which is routinely much larger than what's actually configured
// (confirmed live: qwen3.5:4b reported 262144 architectural vs. 32768 actually running). Caching
// that overestimate forever silently disables the over-budget check for the rest of the process's
// life. getModelCapabilities() now bypasses capabilitiesCache entirely for this branch, so every
// call re-probes Ollama's live state instead of freezing on whatever the first call happened to see.
import { afterEach, expect, test } from "bun:test";
import { updateConfigOverride, deleteConfigOverrideKey } from "../src/config/load.ts";
import { getModelCapabilities } from "../src/models/discovery.ts";

const PROVIDER_ID = "test_ollama_cache_provider";
const originalFetch = globalThis.fetch;

afterEach(async () => {
  globalThis.fetch = originalFetch;
  await deleteConfigOverrideKey("providers", PROVIDER_ID);
});

function mockFetch(psContextLength: number | null, showContextLength: number) {
  globalThis.fetch = (async (url: string | URL) => {
    const href = url.toString();
    if (href.includes("models.dev")) return new Response("{}", { status: 200 });
    if (href.endsWith("/ps")) {
      const models = psContextLength === null ? [] : [{ model: "test-model:latest", context_length: psContextLength }];
      return new Response(JSON.stringify({ models }), { status: 200 });
    }
    if (href.endsWith("/show")) {
      return new Response(
        JSON.stringify({ model_info: { "testfamily.context_length": showContextLength } }),
        { status: 200 }
      );
    }
    throw new Error(`unexpected fetch: ${href}`);
  }) as typeof fetch;
}

test("a later, more accurate /api/ps reading is not shadowed by an earlier /api/show fallback", async () => {
  await updateConfigOverride({
    providers: { [PROVIDER_ID]: { base_url: "http://ollama.test/api", kind: "ollama-native" } },
  });

  // First call: model not yet loaded (empty /api/ps) — falls through to the architectural max.
  mockFetch(null, 262144);
  const first = await getModelCapabilities(PROVIDER_ID, "test-model:latest");
  expect(first.contextLength).toBe(262144);

  // Second call: model is now loaded with its real, much smaller runtime context. If the first
  // result were cached, this would incorrectly still return 262144.
  mockFetch(32768, 262144);
  const second = await getModelCapabilities(PROVIDER_ID, "test-model:latest");
  expect(second.contextLength).toBe(32768);
});

test("a transient failure isn't cached as permanent either — a later successful probe recovers", async () => {
  await updateConfigOverride({
    providers: { [PROVIDER_ID]: { base_url: "http://ollama.test/api", kind: "ollama-native" } },
  });

  globalThis.fetch = (async (url: string | URL) => {
    if (url.toString().includes("models.dev")) return new Response("{}", { status: 200 });
    return new Response("", { status: 500 });
  }) as typeof fetch;
  const first = await getModelCapabilities(PROVIDER_ID, "test-model:latest");
  expect(first.contextLength).toBeNull();

  mockFetch(16384, 128000);
  const second = await getModelCapabilities(PROVIDER_ID, "test-model:latest");
  expect(second.contextLength).toBe(16384);
});
