// buildSystemPrompt assembles run/loop.ts's streamText()
// `system` param fresh every turn — real config/memory-file reads, no mocks, same house style as
// the rest of app/test/*.
import { afterAll, beforeEach, expect, test } from "bun:test";

const { buildSystemPrompt } = await import("../../src/run/systemPrompt.ts");
const { updateConfigOverride, deleteConfigOverrideKey } = await import("../../src/config/load.ts");
const { addMemoryEntry, clearMemory } = await import("../../src/memory/memory.ts");

afterAll(async () => {
  await Promise.all([
    deleteConfigOverrideKey("identity", "name"),
    deleteConfigOverrideKey("identity", "timezone"),
    deleteConfigOverrideKey("providers", "test-provider"),
    deleteConfigOverrideKey("mcp_servers", "test-mcp"),
  ]);
  await clearMemory();
});

beforeEach(async () => {
  await clearMemory();
});

test("omits the identity section entirely when unset", async () => {
  await deleteConfigOverrideKey("identity", "name");
  await deleteConfigOverrideKey("identity", "timezone");
  const prompt = await buildSystemPrompt("test-session");
  expect(prompt).not.toContain("their name is");
  expect(prompt).not.toContain("their timezone is");
});

test("includes name and timezone once identity is set", async () => {
  await updateConfigOverride({ identity: { name: "Alex", timezone: "America/Los_Angeles" } });
  const prompt = await buildSystemPrompt("test-session");
  expect(prompt).toContain("their name is Alex");
  expect(prompt).toContain("their timezone is America/Los_Angeles");
});

test("includes every memory entry with its id", async () => {
  const first = await addMemoryEntry("The user prefers terse replies.");
  const second = await addMemoryEntry("Weekly review is on Fridays.");
  const prompt = await buildSystemPrompt("test-session");
  expect(prompt).toContain(`[${first.id}] The user prefers terse replies.`);
  expect(prompt).toContain(`[${second.id}] Weekly review is on Fridays.`);
});

test("says memory is empty when it has no entries", async () => {
  await clearMemory();
  const prompt = await buildSystemPrompt("test-session");
  expect(prompt).toContain("currently empty");
});

test("describes all three trust tiers", async () => {
  const prompt = await buildSystemPrompt("test-session");
  expect(prompt).toContain("Sandboxed actions stay entirely inside this session's own disposable sandbox");
  expect(prompt).toContain("vault-secret access is gated once");
  expect(prompt).toContain("Egress");
});

test("lists configured MCP servers and model providers as connected services", async () => {
  await updateConfigOverride({
    providers: { "test-provider": { base_url: "https://example.com", label: "Test Provider", api_key_secret: "X" } },
    mcp_servers: { "test-mcp": { url: "https://mcp.example.com", enabled: true } },
  });
  const prompt = await buildSystemPrompt("test-session");
  expect(prompt).toContain("test-mcp");
  expect(prompt).toContain("Test Provider");
});
