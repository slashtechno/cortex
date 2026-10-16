// Tool overrides are written into the server's config table: writes must keep the rest of it, and
// pruning must only happen against a successful, non-empty live tool list.
import { expect, test } from "bun:test";
import { withServer } from "../helpers/mcpServers.ts";

const { setMcpToolOverride, setAllMcpToolPolicies, pruneOrphanedToolOverrides, renameLegacyAutoPolicy, listMcpServers } = await import(
  "../../src/mcp/registry.ts"
);

const URL_ = "https://mcp.example.com/mcp";
const entryFor = async (id: string) => (await listMcpServers()).find((s) => s.id === id);

test("setMcpToolOverride preserves the rest of the server's config (secrets, authMode, etc.)", () =>
  withServer(
    "test_overrides_preserve",
    { url: URL_, secrets: ["SOME_SECRET"], secretHeaders: { SOME_SECRET: "x-api-key" }, authMode: "headers", defaultPolicy: "allow" },
    async (id) => {
      await setMcpToolOverride(id, "some_tool", { policy: "deny" });

      const entry = await entryFor(id);
      expect(entry?.url).toBe(URL_);
      expect(entry?.secrets).toEqual(["SOME_SECRET"]);
      expect(entry?.secretHeaders).toEqual({ SOME_SECRET: "x-api-key" });
      expect(entry?.authMode).toBe("headers");
      expect(entry?.defaultPolicy).toBe("allow");
      expect(entry?.tools.some_tool).toEqual({ policy: "deny" });
    }
  ));

test("setMcpToolOverride with an empty override clears the entry instead of storing a no-op", () =>
  withServer("test_overrides_clear", { url: URL_ }, async (id) => {
    await setMcpToolOverride(id, "some_tool", { policy: "deny" });
    await setMcpToolOverride(id, "some_tool", null);
    expect((await entryFor(id))?.tools.some_tool).toBeUndefined();
  }));

test("setMcpToolOverride against an unknown server returns null and writes nothing", async () => {
  expect(await setMcpToolOverride("does_not_exist_at_all", "some_tool", { policy: "deny" })).toBeNull();
});

test("pruneOrphanedToolOverrides removes only overrides for tools no longer in the live list", () =>
  withServer("test_overrides_prune", { url: URL_ }, async (id) => {
    await setMcpToolOverride(id, "still_here", { policy: "deny" });
    await setMcpToolOverride(id, "removed_upstream", { policy: "deny" });

    await pruneOrphanedToolOverrides(id, ["still_here", "a_new_tool"]);

    const entry = await entryFor(id);
    expect(entry?.tools.still_here).toEqual({ policy: "deny" });
    expect(entry?.tools.removed_upstream).toBeUndefined();
  }));

test("pruneOrphanedToolOverrides is a no-op against an empty live tool list", () =>
  withServer("test_overrides_prune_empty_guard", { url: URL_ }, async (id) => {
    await setMcpToolOverride(id, "some_tool", { policy: "deny" });
    await pruneOrphanedToolOverrides(id, []);
    expect((await entryFor(id))?.tools.some_tool).toEqual({ policy: "deny" });
  }));

test("pruneOrphanedToolOverrides preserves the rest of the server's config too", () =>
  withServer("test_overrides_prune_preserve", { url: URL_, secrets: ["SOME_SECRET"], defaultPolicy: "allow" }, async (id) => {
    await setMcpToolOverride(id, "removed_upstream", { policy: "deny" });
    await pruneOrphanedToolOverrides(id, ["a_new_tool"]);

    const entry = await entryFor(id);
    expect(entry?.url).toBe(URL_);
    expect(entry?.secrets).toEqual(["SOME_SECRET"]);
    expect(entry?.defaultPolicy).toBe("allow");
    expect(entry?.tools.removed_upstream).toBeUndefined();
  }));

test("setAllMcpToolPolicies sets one policy across every named tool in one write", () =>
  withServer("test_overrides_set_all", { url: URL_ }, async (id) => {
    await setAllMcpToolPolicies(id, ["tool_a", "tool_b"], "ask");

    const entry = await entryFor(id);
    expect(entry?.tools.tool_a).toEqual({ policy: "ask" });
    expect(entry?.tools.tool_b).toEqual({ policy: "ask" });
  }));

test("setAllMcpToolPolicies with null clears the named tools' own settings and leaves the others", () =>
  withServer("test_overrides_set_all_default", { url: URL_, tools: { tool_a: { policy: "deny" }, tool_b: { policy: "ask" }, tool_c: { policy: "deny" } } }, async (id) => {
    await setAllMcpToolPolicies(id, ["tool_a", "tool_b"], null);
    expect((await entryFor(id))?.tools).toEqual({ tool_c: { policy: "deny" } });
  }));

test("pruneOrphanedToolOverrides also drops an entry with no policy", () =>
  withServer("test_overrides_prune_empty", { url: URL_, tools: { kept: { policy: "ask" }, leftover: {} } }, async (id) => {
    await pruneOrphanedToolOverrides(id, ["kept", "leftover"]);
    expect((await entryFor(id))?.tools).toEqual({ kept: { policy: "ask" } });
  }));

test("renameLegacyAutoPolicy rewrites a saved auto as allow, on the service and on its tools", () =>
  withServer("test_overrides_rename", { url: URL_, defaultPolicy: "auto" as never, tools: { t: { policy: "auto" as never }, u: { policy: "deny" } } }, async (id) => {
    await renameLegacyAutoPolicy();
    const entry = await entryFor(id);
    expect(entry?.defaultPolicy).toBe("allow");
    expect(entry?.tools).toEqual({ t: { policy: "allow" }, u: { policy: "deny" } });
  }));

test("setAllMcpToolPolicies against an unknown server returns null and writes nothing", async () => {
  expect(await setAllMcpToolPolicies("does_not_exist_at_all", ["a"], "deny")).toBeNull();
});

test("a tool's own policy wins over its service's default, which wins over what the tool declares", async () => {
  const { resolvePolicy } = await import("../../src/mcp/registry.ts");
  const tool = (readOnly: boolean) => ({ name: "t", description: "", inputSchema: {}, readOnly });
  const server = (over: object) => ({ id: "s", url: URL_, tools: {}, ...over }) as never;
  expect(resolvePolicy(server({}), tool(true))).toBe("allow");
  expect(resolvePolicy(server({}), tool(false))).toBe("ask");
  expect(resolvePolicy(server({ defaultPolicy: "deny" }), tool(true))).toBe("deny");
  expect(resolvePolicy(server({ defaultPolicy: "deny", tools: { t: { policy: "allow" } } }), tool(false))).toBe("allow");
});
