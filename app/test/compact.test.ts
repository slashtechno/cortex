// Live: every test here makes a real Ollama Cloud call (the summarization call itself).
// Shared DB/auth/vault fixture (see app/test/setup.ts).
import { expect, test } from "bun:test";

const { createSession, getSession } = await import("../src/db/sessions.ts");
const { appendEvent, getSnapshot } = await import("../src/db/events.ts");
const { compactSession } = await import("../src/run/compact.ts");
const { buildMessages } = await import("../src/run/messages.ts");
const { startRun } = await import("../src/run/startRun.ts");

const LIVE_TIMEOUT = 30_000;

test(
  "compactSession summarizes history into a durable event, replayed by buildMessages",
  async () => {
    const s = createSession({ provider: "ollama-cloud", model: "deepseek-v4.1-flash" });
    appendEvent(s.id, { type: "user.message", text: "My favorite color is teal. Remember that." });
    appendEvent(s.id, { type: "assistant.message", text: "Got it — your favorite color is teal." });

    const before = getSnapshot(s.id).length;
    const result = await compactSession(s.id, "ollama-cloud", "deepseek-v4.1-flash");
    expect(result).not.toBeNull();
    expect(result!.summary.length).toBeGreaterThan(0);
    expect(result!.throughSeq).toBeGreaterThan(0);

    const events = getSnapshot(s.id);
    expect(events.length).toBe(before + 1);
    expect(events.at(-1)!.payload.type).toBe("history.compacted");

    const messages = await buildMessages(s.id, "ollama-cloud", "deepseek-v4.1-flash");
    expect(messages[0]!.content).toContain(result!.summary);
    expect(messages.some((m) => m.content === "My favorite color is teal. Remember that.")).toBe(false);
  },
  LIVE_TIMEOUT
);

test(
  "compactSession returns null when there's nothing new since the last compaction",
  async () => {
    const s = createSession({ provider: "ollama-cloud", model: "deepseek-v4.1-flash" });
    appendEvent(s.id, { type: "user.message", text: "hello" });
    appendEvent(s.id, { type: "assistant.message", text: "hi" });

    const first = await compactSession(s.id, "ollama-cloud", "deepseek-v4.1-flash");
    expect(first).not.toBeNull();

    const second = await compactSession(s.id, "ollama-cloud", "deepseek-v4.1-flash");
    expect(second).toBeNull();
  },
  LIVE_TIMEOUT
);

test(
  "POST /sessions/:id/compact via startRun-adjacent status gating: session status is untouched by compaction",
  async () => {
    const s = createSession({ provider: "ollama-cloud", model: "deepseek-v4.1-flash" });
    appendEvent(s.id, { type: "user.message", text: "hello" });
    appendEvent(s.id, { type: "assistant.message", text: "hi" });

    await compactSession(s.id, "ollama-cloud", "deepseek-v4.1-flash");
    expect(getSession(s.id)!.status).toBe("IDLE");
  },
  LIVE_TIMEOUT
);

test(
  "a scheduled run whose history no longer fits its budget auto-compacts and reaches FINISHED, not ERROR",
  async () => {
    // gpt-oss:20b has the smallest context window (131072 tokens) among ollama-cloud's catalog
    // — with tools: [] and config.toml's max_tokens=65536 reserve, that leaves a ~65536-token
    // (~262144 char) budget. Oversize comfortably past that so the FIRST buildMessages call
    // (inside runLoop, budget-checked) throws HistoryExceedsContextError, forcing the
    // auto-compact branch — config.toml's [agent].auto_compact defaults to "always", which
    // auto-compacts every trigger (including "scheduled", used here).
    const s = createSession({ provider: "ollama-cloud", model: "gpt-oss:20b", trigger: "scheduled" });
    appendEvent(s.id, { type: "user.message", text: "a".repeat(400_000) });
    appendEvent(s.id, { type: "assistant.message", text: "ok" });
    appendEvent(s.id, { type: "user.message", text: "Reply with exactly: done" });

    await startRun(s.id, { tools: [] });

    expect(getSession(s.id)!.status).toBe("FINISHED");
    expect(getSnapshot(s.id).some((e) => e.payload.type === "history.compacted")).toBe(true);
  },
  90_000
);
