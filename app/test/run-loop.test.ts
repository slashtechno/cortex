// Live: every test here makes a real Ollama Cloud call. Default bun:test
// timeout (5s) is too tight for multi-turn scenarios — set generously.
// Shared DB/auth/vault fixture (see app/test/setup.ts).
import { expect, test } from "bun:test";
import { z } from "zod";

const { createSession, getSession } = await import("../src/db/sessions.ts");
const { appendEvent, getSnapshot } = await import("../src/db/events.ts");
const { startRun } = await import("../src/run/startRun.ts");
const { requestStop } = await import("../src/run/abort.ts");

const LIVE_TIMEOUT = 30_000;

test(
  "a plain conversation with no tools reaches FINISHED",
  async () => {
    const s = createSession({ provider: "ollama-cloud", model: "deepseek-v4-flash" });
    appendEvent(s.id, { type: "user.message", text: "Reply with exactly: loop works" });
    await startRun(s.id, { tools: [] });
    expect(getSession(s.id)!.status).toBe("FINISHED");
  },
  LIVE_TIMEOUT
);

test(
  "an ungated tool call executes and the run finishes",
  async () => {
    const s = createSession({ provider: "ollama-cloud", model: "deepseek-v4-flash" });
    appendEvent(s.id, { type: "user.message", text: "What is 47 * 91? Use the multiply tool." });
    let executed = false;
    await startRun(s.id, {
      tools: [
        {
          name: "multiply",
          description: "Multiply two numbers",
          inputSchema: z.object({ a: z.number(), b: z.number() }),
          capability: null,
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

test(
  "a gated tool call pauses for approval and does not execute",
  async () => {
    const s = createSession({ provider: "ollama-cloud", model: "deepseek-v4-flash" });
    appendEvent(s.id, {
      type: "user.message",
      text: "Send an email to bob@example.com saying hi. Use the send_email tool.",
    });
    let executed = false;
    await startRun(s.id, {
      tools: [
        {
          name: "send_email",
          description: "Send an email",
          inputSchema: z.object({ to: z.string(), body: z.string() }),
          capability: "email_send",
          execute: async () => {
            executed = true;
            return { sent: true };
          },
        },
      ],
      checkPermission: async (_sid, call) => ({ allowed: call.capability === null }),
    });
    expect(getSession(s.id)!.status).toBe("WAITING_FOR_CONFIRMATION");
    expect(executed).toBe(false);
    const approvalEvents = getSnapshot(s.id).filter((e) => e.payload.type === "approval.requested");
    expect(approvalEvents.length).toBe(1);
  },
  LIVE_TIMEOUT
);

test(
  "aborting mid-run reaches ERROR, not a silent clean finish",
  async () => {
    const s = createSession({ provider: "ollama-cloud", model: "deepseek-v4-flash" });
    appendEvent(s.id, {
      type: "user.message",
      text: "Write a very long, detailed 2000-word essay about the history of computing, one word at a time.",
    });
    const runPromise = startRun(s.id, { tools: [] });
    setTimeout(() => requestStop(s.id), 50);
    await runPromise;
    expect(getSession(s.id)!.status).toBe("ERROR");
  },
  LIVE_TIMEOUT
);

test(
  "multiple ungated tool calls in one turn all run, no extra round trip needed",
  async () => {
    // Prompts for two independent lookups a model is likely to batch into
    // one turn. Whether or not this particular model/prompt actually
    // triggers a multi-call turn, the invariant that must hold either way:
    // the run reaches FINISHED, and every logged tool.call has a matching
    // tool.result — no dangling tool-call left in the reconstructed history.
    const s = createSession({ provider: "ollama-cloud", model: "deepseek-v4-flash" });
    appendEvent(s.id, {
      type: "user.message",
      text: "Use the lookup tool to look up both 'france' and 'japan' — call it once per country.",
    });
    await startRun(s.id, {
      tools: [
        {
          name: "lookup",
          description: "Look up a fact about a country by name",
          inputSchema: z.object({ country: z.string() }),
          capability: null,
          execute: async (args: any) => ({ capital: args.country === "france" ? "Paris" : "Tokyo" }),
        },
      ],
    });
    expect(getSession(s.id)!.status).toBe("FINISHED");

    const events = getSnapshot(s.id).map((e) => e.payload);
    const toolCallIds = events.filter((e) => e.type === "tool.call").map((e: any) => e.callId);
    const toolResultIds = events.filter((e) => e.type === "tool.result").map((e: any) => e.callId);
    expect(toolCallIds.every((id) => toolResultIds.includes(id))).toBe(true);
  },
  LIVE_TIMEOUT
);

test(
  "an ungated prefix + a gated call from the same turn: prefix runs, pause is clean",
  async () => {
    // The one branch that actually changed in loop.ts: gates on the args
    // (not the tool name) via checkPermission, so this is deterministic
    // regardless of which of the three lookups the model happens to gate
    // on — batch order/size isn't fully controllable, so this asserts the
    // invariants that must hold no matter the shape: everything logged
    // before the pause has a result, exactly one approval is pending, and
    // it has no result yet.
    const s = createSession({ provider: "ollama-cloud", model: "deepseek-v4-flash" });
    appendEvent(s.id, {
      type: "user.message",
      text: "Use the lookup tool to look up 'france', 'germany', and 'japan' — call it once per country.",
    });
    const GATED_COUNTRY = "germany";
    const executed: string[] = [];
    await startRun(s.id, {
      tools: [
        {
          name: "lookup",
          description: "Look up a fact about a country by name",
          inputSchema: z.object({ country: z.string() }),
          capability: "lookup_gated",
          execute: async (args: any) => {
            executed.push(args.country);
            return { capital: "some-capital" };
          },
        },
      ],
      checkPermission: async (_sid, call) => ({ allowed: (call.args as any).country !== GATED_COUNTRY }),
    });

    expect(getSession(s.id)!.status).toBe("WAITING_FOR_CONFIRMATION");
    expect(executed).not.toContain(GATED_COUNTRY);

    const events = getSnapshot(s.id).map((e) => e.payload);
    const toolCalls = events.filter((e) => e.type === "tool.call") as any[];
    const approvalRequests = events.filter((e) => e.type === "approval.requested") as any[];
    const resultIds = new Set((events.filter((e) => e.type === "tool.result") as any[]).map((e) => e.callId));

    const ungatedPrefixHasResults = toolCalls
      .filter((c) => !approvalRequests.some((a) => a.callId === c.callId))
      .every((c) => resultIds.has(c.callId));
    expect(ungatedPrefixHasResults).toBe(true);
    expect(approvalRequests.length).toBe(1);
    expect(resultIds.has(approvalRequests[0].callId)).toBe(false);
  },
  LIVE_TIMEOUT
);
