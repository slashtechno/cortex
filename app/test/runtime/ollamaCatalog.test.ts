// The production path: config provider -> catalog.ensure() -> pi-ai models -> native /api/chat.
import { afterEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { normalizeContext, type Api, type Model } from "@earendil-works/pi-ai";
import { useFetchStub } from "../helpers/stubFetch.ts";

const { updateConfigOverride, deleteConfigOverrideKey } = await import("../../src/config/load.ts");
const { createCortexModelCatalog } = await import("../../src/runtime/piDurable/models.ts");
const { setVaultSecret, deleteVaultSecret } = await import("../../src/vault/vault.ts");

const stub = useFetchStub();
const fixture = readFileSync(join(import.meta.dir, "../fixtures/ollama-chat-tool.ndjson"), "utf8");
const PROVIDER = "test_ollama_catalog_provider";
const SECRET = "TEST_OLLAMA_CATALOG_KEY";
const BASE = "http://ollama.test/api";

afterEach(async () => {
  await deleteConfigOverrideKey("providers", PROVIDER);
  await deleteVaultSecret(SECRET);
});

const context = normalizeContext({ systemPrompt: "Be brief.", messages: [{ role: "user", content: "Hi", timestamp: 0 }], tools: [] });

// Serves /show and /chat; returns what /chat saw.
function serveOllama(thinking: unknown = { values: [false, true] }) {
  const chats: { url: string; body: any; auth: string | null }[] = [];
  stub([
    ["models.dev", () => new Response("{}")],
    [/\/ps$/, () => Response.json({ models: [] })],
    [/\/show$/, () => Response.json({ model_info: { "x.context_length": 262144 }, capabilities: ["completion", "thinking"], thinking })],
    [
      /\/chat$/,
      (url, init) => {
        chats.push({ url, body: JSON.parse(String(init!.body)), auth: new Headers(init!.headers).get("authorization") });
        return new Response(fixture, { headers: { "Content-Type": "application/x-ndjson" } });
      },
    ],
  ]);
  return chats;
}

async function chat(provider: Record<string, unknown>, options: Record<string, unknown> = {}) {
  await updateConfigOverride({ providers: { [PROVIDER]: { base_url: BASE, ...provider } } });
  const catalog = createCortexModelCatalog();
  await catalog.ensure({ provider: PROVIDER, model: "m" });
  const model = catalog.models.getAllModels(PROVIDER)[0]! as Model<Api>;
  return catalog.models.streamSimple(model, context, options as never).result();
}

test("an ollama-local provider talks to /api/chat and sends num_ctx only from context_length", async () => {
  const chats = serveOllama();
  const msg = await chat({ kind: "ollama-local", context_length: 8192 }, { reasoning: "low" });
  expect(msg.stopReason).toBe("toolUse");
  expect(chats[0]!.url).toMatch(/\/api\/chat$/);
  expect(chats[0]!.body).toMatchObject({ model: "m", think: true, options: { num_ctx: 8192 } });
  expect(chats[0]!.auth).toBeNull();

  await chat({ kind: "ollama-local" });
  expect(chats[1]!.body.options?.num_ctx).toBeUndefined();
});

test("an ollama-cloud provider never sends num_ctx and sends its key as a Bearer token", async () => {
  await setVaultSecret(SECRET, "sekret");
  const chats = serveOllama();
  await chat({ kind: "ollama-cloud", context_length: 8192, api_key_secret: SECRET });
  expect(chats[0]!.body.options?.num_ctx).toBeUndefined();
  expect(chats[0]!.auth).toBe("Bearer sekret");
});

test("named thinking levels from /api/show reach Ollama as the same word", async () => {
  const chats = serveOllama({ values: ["low", "medium", "high"] });
  await chat({ kind: "ollama-local" }, { reasoning: "high" });
  expect(chats[0]!.body.think).toBe("high");
});
