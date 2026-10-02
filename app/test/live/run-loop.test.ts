// Live: real Ollama Cloud model calls through startRun. Deterministic loop cases are in run/loop.test.ts.
import { expect, test } from "bun:test";
import { z } from "zod";
import { makeSession } from "../helpers/fixtures.ts";

const { getSession } = await import("../../src/db/sessions.ts");
const { appendEvent } = await import("../../src/db/events.ts");
const { startRun } = await import("../../src/run/startRun.ts");

const LIVE_TIMEOUT = 30_000;

test(
  "a plain conversation with no tools reaches FINISHED",
  async () => {
    const s = makeSession();
    appendEvent(s.id, { type: "user.message", text: "Reply with exactly: loop works" });
    await startRun(s.id, { tools: [] });
    expect(getSession(s.id)!.status).toBe("FINISHED");
  },
  LIVE_TIMEOUT
);

test(
  "an ungated tool call executes and the run finishes",
  async () => {
    const s = makeSession();
    appendEvent(s.id, { type: "user.message", text: "What is 47 * 91? Use the multiply tool." });
    let executed = false;
    await startRun(s.id, {
      tools: [
        {
          name: "multiply",
          description: "Multiply two numbers",
          inputSchema: z.object({ a: z.number(), b: z.number() }),
          trust: "sandboxed",
          execute: async (args: any) => {
            executed = true;
            return { result: args.a * args.b };
          },
        },
      ],
    });
    expect(executed).toBe(true);
    expect(getSession(s.id)!.status).toBe("FINISHED");
  },
  LIVE_TIMEOUT
);
