// Service names must not read as tool names; they are reached only through the connection tools.
import { afterAll, expect, test } from "bun:test";
import { makeSession } from "../helpers/fixtures.ts";
import { makeMemoryBox } from "../helpers/fakeRuntime.ts";

process.env.BOX_WORKSPACE = "/workspace";
const { updateConfigOverride, deleteConfigOverrideKey } = await import("../../src/config/load.ts");
const { buildSystemPrompt } = await import("../../src/runtime/systemPrompt.ts");

const ID = "test_prompt_service";
afterAll(() => deleteConfigOverrideKey("mcp_servers", ID));

test("connected services are named and described as reached only through the connection tools", async () => {
  await updateConfigOverride({ mcp_servers: { [ID]: { url: "https://mcp.example.com/x", secrets: [], secretHeaders: {}, enabled: true, description: "Example — web search." } } });
  const prompt = await buildSystemPrompt(makeSession().id, makeMemoryBox());
  expect(prompt).toContain(`${ID} (Example — web search.)`);
  expect(prompt).toContain("These are not tools: use connection_search");
});
