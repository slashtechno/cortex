// Live: judgeContinuation makes a real [classifier] call. Pins the two judgments the loop relies
// on — a mid-task progress note continues, a final answer or question does not — and that a
// failure (no classifier) resolves to "finished". Shared fixture (see app/test/setup.ts).
import { expect, test } from "bun:test";

const { judgeContinuation } = await import("../../src/run/continuation.ts");

const LIVE_TIMEOUT = 30_000;
const GOAL = "Get me the cheapest option for the 10 closest PO box locations near 54904.";

test(
  "a progress note announcing more work to do is judged unfinished",
  async () => {
    expect(await judgeContinuation(GOAL, "Pickett: $80. Two left — Van Dyne and Larsen next.")).toBe(true);
  },
  LIVE_TIMEOUT
);

test(
  "a final answer is judged finished",
  async () => {
    const reply =
      "Cheapest Size 1 box among the 10 closest: $80/year at Winnebago, Butte Des Morts, Winneconne, Waukau, " +
      "Pickett, Van Dyne and Larsen. Oshkosh is $222 and Downtown Oshkosh is waitlisted. Full table saved to pobox_results.md.";
    expect(await judgeContinuation(GOAL, reply)).toBe(false);
  },
  LIVE_TIMEOUT
);

test(
  "a question back to the user is judged finished",
  async () => {
    expect(await judgeContinuation(GOAL, "Do you want Size 1 only, or should I compare all five sizes?")).toBe(false);
  },
  LIVE_TIMEOUT
);

test("an already-aborted signal resolves to finished, never continue", async () => {
  const controller = new AbortController();
  controller.abort();
  expect(await judgeContinuation(GOAL, "Two left, continuing.", controller.signal)).toBe(false);
});
