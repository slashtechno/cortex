// resolveTokenBudget: today's budget for large windows, a shrunk output reserve for small ones, and a clear
// error (not a silently skipped check) when the system prompt and tools alone fill the window.
import { expect, test } from "bun:test";
import { z } from "zod";
import { useConfigOverride } from "../helpers/config.ts";
import { mockSrcModule } from "../helpers/mockModule.ts";

let contextLength: number | null = null;
await mockSrcModule<typeof import("../../src/models/discovery.ts")>("models/discovery.ts", () => ({
  getModelCapabilities: async () => ({ vision: false, contextLength, reasoning: null, reasoningEffortOptions: [] }),
}));
useConfigOverride("model", { max_tokens: 65536 });

const { resolveTokenBudget, reserveTokensFor, estimateToolOverheadTokens, ContextWindowTooSmallError, capToWindow } = await import(
  "../../src/run/tokenBudget.ts"
);
const { toolSchemaChars } = await import("../../src/run/toolDef.ts");

const OVERHEAD = 8_700;

test("windows of 128k and up keep the original reserve and budget exactly", async () => {
  for (const window of [128_000, 200_000, 1_000_000]) {
    contextLength = window;
    const { budget } = await resolveTokenBudget("p", "m", [], OVERHEAD);
    expect(budget).toBe(window - reserveTokensFor(window, 65_536, 0.75) - OVERHEAD);
  }
});

test("a large max_tokens shrinks to the compaction headroom instead of leaving a 16k window no history", async () => {
  contextLength = 16_384;
  const { budget } = await resolveTokenBudget("p", "m", [], OVERHEAD);
  expect(budget).toBe(16_384 - Math.floor(16_384 * 0.25) - OVERHEAD);
  expect(budget).toBeGreaterThan(0);
});

test("a window the system prompt and tools alone fill is an error that names the window", async () => {
  contextLength = 4_096;
  const err = await resolveTokenBudget("p", "m", [], OVERHEAD).catch((e) => e);
  expect(err).toBeInstanceOf(ContextWindowTooSmallError);
  expect(err.message).toContain("4096-token context window");
});

test("an unknown window skips the check", async () => {
  contextLength = null;
  expect((await resolveTokenBudget("p", "m", [], OVERHEAD)).budget).toBeNull();
});

test("the tool estimate counts the schema body, not a flat allowance", () => {
  const small = { name: "t", description: "d", inputSchema: z.object({}), trust: "sandboxed" as const, execute: async () => ({}) };
  const big = { ...small, inputSchema: z.object({ path: z.string().describe("x".repeat(400)), mode: z.enum(["a", "b", "c"]) }) };
  expect(toolSchemaChars(big.inputSchema)).toBeGreaterThan(toolSchemaChars(small.inputSchema) + 400);
  expect(estimateToolOverheadTokens([big])).toBeGreaterThan(estimateToolOverheadTokens([small]) + 90);
});

test("capToWindow only lowers a configured size, and never for windows of 128k and up", () => {
  for (const window of [128_000, 200_000, 1_000_000]) {
    expect(capToWindow(20_000, window)).toBe(20_000); // compact_keep_recent_tokens default
    expect(capToWindow(24_000, window, 4)).toBe(24_000); // max_tool_result_chars default, in characters
  }
  expect(capToWindow(20_000, 16_384)).toBe(4_096);
  expect(capToWindow(24_000, 16_384, 4)).toBe(16_384);
  expect(capToWindow(20_000, null)).toBe(20_000);
});
