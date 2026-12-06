// The context meter turns amber at 70% and red at 90%, and writes token counts short.
import { expect, test } from "bun:test";
import { formatTokens, toneFor } from "../src/components/ContextMeter.tsx";

test("the tone changes at 70% and 90%", () => {
  expect([0, 69, 70, 89, 90, 100].map(toneFor)).toEqual(["ok", "ok", "warn", "warn", "full", "full"]);
});

test("token counts are written short", () => {
  expect([950, 1500, 32768, 128000].map(formatTokens)).toEqual(["950", "1.5k", "32.8k", "128k"]);
});
