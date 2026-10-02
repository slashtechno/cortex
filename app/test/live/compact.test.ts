// Live: compactSession summarizes with a real Ollama Cloud model call.
import { expect, test } from "bun:test";
import { makeSession } from "../helpers/fixtures.ts";

const { appendEvent, getSnapshot } = await import("../../src/db/events.ts");
const { compactSession } = await import("../../src/run/compact.ts");

test(
  "compactSession writes a non-empty summary as a history.compacted event",
  async () => {
    const s = makeSession();
    appendEvent(s.id, { type: "user.message", text: "My favorite color is teal. Remember that." });
    appendEvent(s.id, { type: "assistant.message", text: "Got it — your favorite color is teal." });

    const result = await compactSession(s.id, "ollama-cloud", "deepseek-v4.1-flash");
    expect(result!.summary.length).toBeGreaterThan(0);
    expect(getSnapshot(s.id).at(-1)!.payload.type).toBe("history.compacted");
  },
  30_000
);
