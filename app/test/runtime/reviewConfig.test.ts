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
