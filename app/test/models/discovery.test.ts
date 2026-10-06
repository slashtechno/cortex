// Ollama context-window discovery. /api/ps (the loaded runtime window) wins over /api/show (the architectural
// maximum), and results for ollama-native providers are re-probed on every call rather than cached.
import { afterEach, expect, test } from "bun:test";
import { useFetchStub } from "../helpers/stubFetch.ts";

const { updateConfigOverride, deleteConfigOverrideKey } = await import("../../src/config/load.ts");
const { getModelCapabilities, ollamaNativeContextLength } = await import("../../src/models/discovery.ts");

const stub = useFetchStub();
const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
const failing = () => new Response("", { status: 500 });

// ps/show are the response bodies, or null to answer 500.
function stubOllama(opts: { ps?: unknown | null; show?: unknown | null }) {
  stub([
    ["models.dev", () => ok({})],
    ["/ps", () => (opts.ps === null ? failing() : ok(opts.ps ?? { models: [] }))],
    ["/show", () => (opts.show === null ? failing() : ok(opts.show ?? {}))],
  ]);
}

const BASE = "http://ollama.test/api";

test("prefers /api/ps's runtime context_length over /api/show's architectural max when the model is loaded", async () => {
  stubOllama({
    ps: { models: [{ model: "lfm2.5:latest", context_length: 16384 }] },
    show: { model_info: { "lfm2moe.context_length": 128000 } },
  });
  expect(await ollamaNativeContextLength(BASE, "lfm2.5:latest")).toBe(16384);
});

test("falls back to /api/show's architectural max when the model isn't currently loaded", async () => {
  stubOllama({ ps: { models: [] }, show: { model_info: { "llama.context_length": 128000 } } });
  expect(await ollamaNativeContextLength(BASE, "some-other-model:latest")).toBe(128000);
});

test("extracts the context_length key regardless of model-family prefix", async () => {
  stubOllama({ show: { model_info: { "qwen2.context_length": 32768 } } });
  expect(await ollamaNativeContextLength(BASE, "qwen-thing")).toBe(32768);
});

test("ignores an /api/ps entry for a different loaded model", async () => {
  stubOllama({
    ps: { models: [{ model: "other-model:latest", context_length: 8192 }] },
    show: { model_info: { "llama.context_length": 128000 } },
  });
  expect(await ollamaNativeContextLength(BASE, "lfm2.5:latest")).toBe(128000);
});

test("returns null when both Ollama endpoints fail", async () => {
  stubOllama({ ps: null, show: null });
  expect(await ollamaNativeContextLength(BASE, "unreachable-model")).toBeNull();
});

const PROVIDER_ID = "test_ollama_cache_provider";
afterEach(() => deleteConfigOverrideKey("providers", PROVIDER_ID));

test("getModelCapabilities re-probes an ollama-native provider, so a later /api/ps reading is not shadowed by an earlier /api/show fallback", async () => {
  await updateConfigOverride({ providers: { [PROVIDER_ID]: { base_url: BASE, kind: "ollama-native" } } });

  stubOllama({ show: { model_info: { "testfamily.context_length": 262144 } } });
  expect((await getModelCapabilities(PROVIDER_ID, "test-model:latest")).contextLength).toBe(262144);

  stubOllama({ ps: { models: [{ model: "test-model:latest", context_length: 32768 }] }, show: { model_info: { "testfamily.context_length": 262144 } } });
  expect((await getModelCapabilities(PROVIDER_ID, "test-model:latest")).contextLength).toBe(32768);
});

test("a transient failure isn't cached as permanent: a later successful probe recovers", async () => {
  await updateConfigOverride({ providers: { [PROVIDER_ID]: { base_url: BASE, kind: "ollama-native" } } });

  stubOllama({ ps: null, show: null });
  expect((await getModelCapabilities(PROVIDER_ID, "test-model:latest")).contextLength).toBeNull();

  stubOllama({ ps: { models: [{ model: "test-model:latest", context_length: 16384 }] } });
  expect((await getModelCapabilities(PROVIDER_ID, "test-model:latest")).contextLength).toBe(16384);
});

test("a provider's context_length replaces detection and skips the Ollama probe", async () => {
  let probed = false;
  stub([
    ["models.dev", () => ok({})],
    [/\/(ps|show)$/, () => ((probed = true), ok({ models: [], model_info: { "x.context_length": 262144 } }))],
  ]);
  await updateConfigOverride({ providers: { [PROVIDER_ID]: { base_url: BASE, kind: "ollama-native", context_length: 16384 } } });
  expect((await getModelCapabilities(PROVIDER_ID, "any-model")).contextLength).toBe(16384);
  expect(probed).toBe(false);
});

test("a context_length on a provider with no detection (openai-compatible) still sets the window", async () => {
  stub([["models.dev", () => ok({})]]);
  await updateConfigOverride({ providers: { [PROVIDER_ID]: { base_url: "http://llama.test/v1", context_length: 8192 } } });
  expect((await getModelCapabilities(PROVIDER_ID, "local-gguf")).contextLength).toBe(8192);
});
