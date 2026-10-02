// Live: generateSessionTitle calls the real [classifier] model.
import { expect, test } from "bun:test";

const { generateSessionTitle } = await import("../../src/sessions/generateTitle.ts");

test(
  "generateSessionTitle produces a short title",
  async () => {
    const title = await generateSessionTitle("What's the weather like today in New York City?");
    expect(title).not.toBeNull();
    expect(title!.length).toBeGreaterThan(0);
    expect(title!.length).toBeLessThanOrEqual(80);
  },
  30_000
);
