// The shipped config must not pin the decision-model URL, or it beats CORTEX_REVIEW_URL and auto mode cannot reach the host's Ollama from the container.
import { afterEach, expect, test } from "bun:test";

const { reviewConfig } = await import("../../src/runtime/index.ts");

const saved = process.env.CORTEX_REVIEW_URL;
afterEach(() => {
  if (saved === undefined) delete process.env.CORTEX_REVIEW_URL;
  else process.env.CORTEX_REVIEW_URL = saved;
});

test("the decision model URL follows CORTEX_REVIEW_URL", async () => {
  process.env.CORTEX_REVIEW_URL = "http://host.docker.internal:11434";
  expect((await reviewConfig()).url).toBe("http://host.docker.internal:11434");
});

test("a named provider supplies the server root and its key; the url setting is ignored", async () => {
  const { updateConfigOverride } = await import("../../src/config/load.ts");
  const { setVaultSecret } = await import("../../src/vault/vault.ts");
  await setVaultSecret("REVIEW_TEST_KEY", "secret-123");
  await updateConfigOverride({
    providers: { "review-test": { base_url: "https://ollama.example/api", kind: "ollama-cloud", api_key_secret: "REVIEW_TEST_KEY" } },
    review: { provider: "review-test", url: "http://ignored:1" },
  });
  const cfg = await reviewConfig();
  expect(cfg.url).toBe("https://ollama.example");
  expect(await cfg.apiKey?.()).toBe("secret-123");
});
