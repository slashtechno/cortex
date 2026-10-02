// Tool overrides are written into the server's config table: writes must keep the rest of it, and
// pruning must only happen against a successful, non-empty live tool list.
import { expect, test } from "bun:test";
import { withServer } from "../helpers/mcpServers.ts";

const { setMcpToolOverride, setAllMcpToolOverrides, pruneOrphanedToolOverrides, listMcpServers } = await import(
  "../../src/mcp/registry.ts"
);

const URL_ = "https://mcp.example.com/mcp";
const entryFor = async (id: string) => (await listMcpServers()).find((s) => s.id === id);

test("setMcpToolOverride preserves the rest of the server's config (secrets, authMode, etc.)", () =>
  withServer(
    "test_overrides_preserve",
    { url: URL_, secrets: ["SOME_SECRET"], secretHeaders: { SOME_SECRET: "x-api-key" }, authMode: "headers", defaultSafe: true },
    async (id) => {
      await setMcpToolOverride(id, "some_tool", { enabled: false });

      const entry = await entryFor(id);
      expect(entry?.url).toBe(URL_);
      expect(entry?.secrets).toEqual(["SOME_SECRET"]);
      expect(entry?.secretHeaders).toEqual({ SOME_SECRET: "x-api-key" });
      expect(entry?.authMode).toBe("headers");
      expect(entry?.defaultSafe).toBe(true);
      expect(entry?.tools.some_tool).toEqual({ enabled: false });
    }
  ));

test("setMcpToolOverride with an empty override clears the entry instead of storing a no-op", () =>
  withServer("test_overrides_clear", { url: URL_ }, async (id) => {
    await setMcpToolOverride(id, "some_tool", { enabled: false });
    await setMcpToolOverride(id, "some_tool", null);
    expect((await entryFor(id))?.tools.some_tool).toBeUndefined();
  }));

test("setMcpToolOverride against an unknown server returns null and writes nothing", async () => {
  expect(await setMcpToolOverride("does_not_exist_at_all", "some_tool", { enabled: false })).toBeNull();
});

test("pruneOrphanedToolOverrides removes only overrides for tools no longer in the live list", () =>
  withServer("test_overrides_prune", { url: URL_ }, async (id) => {
    await setMcpToolOverride(id, "still_here", { enabled: false });
    await setMcpToolOverride(id, "removed_upstream", { enabled: false });

    await pruneOrphanedToolOverrides(id, ["still_here", "a_new_tool"]);

    const entry = await entryFor(id);
    expect(entry?.tools.still_here).toEqual({ enabled: false });
    expect(entry?.tools.removed_upstream).toBeUndefined();
  }));

test("pruneOrphanedToolOverrides is a no-op against an empty live tool list", () =>
  withServer("test_overrides_prune_empty_guard", { url: URL_ }, async (id) => {
    await setMcpToolOverride(id, "some_tool", { enabled: false });
    await pruneOrphanedToolOverrides(id, []);
    expect((await entryFor(id))?.tools.some_tool).toEqual({ enabled: false });
  }));

test("pruneOrphanedToolOverrides preserves the rest of the server's config too", () =>
  withServer("test_overrides_prune_preserve", { url: URL_, secrets: ["SOME_SECRET"], defaultSafe: true }, async (id) => {
    await setMcpToolOverride(id, "removed_upstream", { enabled: false });
    await pruneOrphanedToolOverrides(id, ["a_new_tool"]);

    const entry = await entryFor(id);
    expect(entry?.url).toBe(URL_);
    expect(entry?.secrets).toEqual(["SOME_SECRET"]);
    expect(entry?.defaultSafe).toBe(true);
    expect(entry?.tools.removed_upstream).toBeUndefined();
  }));

test("setAllMcpToolOverrides sets enabled across every named tool in one write, keeping existing trust overrides", () =>
  withServer("test_overrides_set_all", { url: URL_ }, async (id) => {
    await setMcpToolOverride(id, "tool_c", { trust: "sandboxed" });

    await setAllMcpToolOverrides(id, ["tool_a", "tool_b", "tool_c"], false);

    const entry = await entryFor(id);
    expect(entry?.tools.tool_a).toEqual({ enabled: false });
    expect(entry?.tools.tool_b).toEqual({ enabled: false });
    expect(entry?.tools.tool_c).toEqual({ enabled: false, trust: "sandboxed" });
  }));

test("setAllMcpToolOverrides against an unknown server returns null and writes nothing", async () => {
  expect(await setAllMcpToolOverrides("does_not_exist_at_all", ["a"], false)).toBeNull();
});
