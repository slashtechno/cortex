// [classifier] with an empty provider or name sends aux calls to the default [model], with that provider's num_ctx.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { useConfigOverride } from "../helpers/config.ts";
import { useFetchStub } from "../helpers/stubFetch.ts";

const { updateConfigOverride, deleteConfigOverrideKey } = await import("../../src/config/load.ts");
const { callAuxModel } = await import("../../src/classifier/auxModel.ts");

const ID = "test_aux_local";
useConfigOverride("model", { provider: ID, name: "local-main" });
const stub = useFetchStub();

beforeAll(() => updateConfigOverride({ providers: { [ID]: { base_url: "http://ollama.test/api", kind: "ollama-native", context_length: 12288 } } }));
afterAll(() => deleteConfigOverrideKey("providers", ID));

function captureChat() {
  const seen: any[] = [];
  stub([
    [
      "/api/chat",
      (_url, init) => {
        seen.push(JSON.parse(String(init?.body)));
        return new Response(JSON.stringify({ model: "m", created_at: "2026-01-01T00:00:00Z", message: { role: "assistant", content: "FLAG" }, done: true }), {
          headers: { "Content-Type": "application/json" },
        });
      },
    ],
  ]);
  return seen;
}

test("an empty classifier name uses the default model and its num_ctx", async () => {
  await updateConfigOverride({ classifier: { provider: ID, name: "" } });
  const seen = captureChat();
  expect(await callAuxModel("sys", "user")).toBe("FLAG");
  expect(seen[0].model).toBe("local-main");
  expect(seen[0].options.num_ctx).toBe(12288);
  await deleteConfigOverrideKey("classifier", "provider");
  await deleteConfigOverrideKey("classifier", "name");
});

test("an empty classifier provider uses the default model too", async () => {
  await updateConfigOverride({ classifier: { provider: "", name: "some-cloud-model" } });
  const seen = captureChat();
  await callAuxModel("sys", "user");
  expect(seen[0].model).toBe("local-main");
  await deleteConfigOverrideKey("classifier", "provider");
  await deleteConfigOverrideKey("classifier", "name");
});

test("a fully set classifier keeps using its own model", async () => {
  await updateConfigOverride({ classifier: { provider: ID, name: "tiny-judge" } });
  const seen = captureChat();
  await callAuxModel("sys", "user");
  expect(seen[0].model).toBe("tiny-judge");
  await deleteConfigOverrideKey("classifier", "provider");
  await deleteConfigOverrideKey("classifier", "name");
});
