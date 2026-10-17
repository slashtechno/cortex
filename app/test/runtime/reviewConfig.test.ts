// auto mode's decision model comes from a configured Ollama provider; without one every call asks.
import { expect, test } from "bun:test";
import { deleteConfigOverrideKey, updateConfigOverride } from "../../src/config/load.ts";
import { setVaultSecret } from "../../src/vault/vault.ts";

const { reviewConfig } = await import("../../src/runtime/index.ts");

test("no provider chosen means no decision model", async () => {
  await deleteConfigOverrideKey("review", "provider");
  expect(await reviewConfig()).toBeNull();
});

test("a provider that was removed means no decision model", async () => {
  await updateConfigOverride({ review: { provider: "gone" } });
  expect(await reviewConfig()).toBeNull();
  await deleteConfigOverrideKey("review", "provider");
});

test("a named provider supplies the server root, its key and its kind's default model", async () => {
  await setVaultSecret("REVIEW_TEST_KEY", "secret-123");
  await updateConfigOverride({
    providers: { "review-test": { base_url: "https://ollama.example/api", kind: "ollama-cloud", api_key_secret: "REVIEW_TEST_KEY" } },
    review: { provider: "review-test" },
  });
  const cfg = await reviewConfig();
  expect(cfg?.url).toBe("https://ollama.example");
  expect(cfg?.model).toBe("clef:cloud");
  expect(await cfg?.apiKey?.()).toBe("secret-123");
  await deleteConfigOverrideKey("review", "provider");
});
