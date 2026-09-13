// Regression for the two risks flagged before this was built: (1) writing a tool override must
// never wipe the rest of a server's config (updateConfigOverride's shallow per-section merge
// replaces the whole [id] table — see mcp/registry.ts's setMcpToolOverride comment), and (2)
// pruneOrphanedToolOverrides must never delete an override just because a connection attempt
// happened to fail or return zero tools — only a genuine, successful, non-empty tool list from
// that exact server is grounds to prune anything.
import { expect, test } from "bun:test";

const {
  upsertMcpServer,
  removeMcpServer,
  setMcpToolOverride,
  setAllMcpToolOverrides,
  pruneOrphanedToolOverrides,
  listMcpServers,
} = await import("../src/mcp/registry.ts");

async function cleanup(id: string) {
  await removeMcpServer(id);
}

test("setMcpToolOverride preserves the rest of the server's config (secrets, authMode, etc.)", async () => {
  const id = "test_overrides_preserve";
  await cleanup(id);
  try {
    await upsertMcpServer(id, {
      url: "https://mcp.example.com/mcp",
      secrets: ["SOME_SECRET"],
      secretHeaders: { SOME_SECRET: "x-api-key" },
      authMode: "headers",
      defaultSafe: true,
    });
    await setMcpToolOverride(id, "some_tool", { enabled: false });

    const entry = (await listMcpServers()).find((s) => s.id === id);
    expect(entry?.url).toBe("https://mcp.example.com/mcp");
    expect(entry?.secrets).toEqual(["SOME_SECRET"]);
    expect(entry?.secretHeaders).toEqual({ SOME_SECRET: "x-api-key" });
    expect(entry?.authMode).toBe("headers");
    expect(entry?.defaultSafe).toBe(true);
    expect(entry?.tools.some_tool).toEqual({ enabled: false });
  } finally {
    await cleanup(id);
  }
});

test("setMcpToolOverride with an empty override clears the entry instead of storing a no-op", async () => {
  const id = "test_overrides_clear";
  await cleanup(id);
  try {
    await upsertMcpServer(id, { url: "https://mcp.example.com/mcp" });
    await setMcpToolOverride(id, "some_tool", { enabled: false });
    await setMcpToolOverride(id, "some_tool", null);

    const entry = (await listMcpServers()).find((s) => s.id === id);
    expect(entry?.tools.some_tool).toBeUndefined();
  } finally {
    await cleanup(id);
  }
});

test("setMcpToolOverride against an unknown server returns null and writes nothing", async () => {
  expect(await setMcpToolOverride("does_not_exist_at_all", "some_tool", { enabled: false })).toBeNull();
});

test("pruneOrphanedToolOverrides removes only overrides for tools no longer in the live list", async () => {
  const id = "test_overrides_prune";
  await cleanup(id);
  try {
    await upsertMcpServer(id, { url: "https://mcp.example.com/mcp" });
    await setMcpToolOverride(id, "still_here", { enabled: false });
    await setMcpToolOverride(id, "removed_upstream", { enabled: false });

    await pruneOrphanedToolOverrides(id, ["still_here", "a_new_tool"]);

    const entry = (await listMcpServers()).find((s) => s.id === id);
    expect(entry?.tools.still_here).toEqual({ enabled: false });
    expect(entry?.tools.removed_upstream).toBeUndefined();
  } finally {
    await cleanup(id);
  }
});

test("pruneOrphanedToolOverrides is a no-op against an empty live tool list — a failed/degraded connect must never wipe overrides", async () => {
  const id = "test_overrides_prune_empty_guard";
  await cleanup(id);
  try {
    await upsertMcpServer(id, { url: "https://mcp.example.com/mcp" });
    await setMcpToolOverride(id, "some_tool", { enabled: false });

    await pruneOrphanedToolOverrides(id, []);

    const entry = (await listMcpServers()).find((s) => s.id === id);
    expect(entry?.tools.some_tool).toEqual({ enabled: false });
  } finally {
    await cleanup(id);
  }
});

test("pruneOrphanedToolOverrides preserves the rest of the server's config too", async () => {
  const id = "test_overrides_prune_preserve";
  await cleanup(id);
  try {
    await upsertMcpServer(id, {
      url: "https://mcp.example.com/mcp",
      secrets: ["SOME_SECRET"],
      defaultSafe: true,
    });
    await setMcpToolOverride(id, "removed_upstream", { enabled: false });
    await pruneOrphanedToolOverrides(id, ["a_new_tool"]);

    const entry = (await listMcpServers()).find((s) => s.id === id);
    expect(entry?.url).toBe("https://mcp.example.com/mcp");
    expect(entry?.secrets).toEqual(["SOME_SECRET"]);
    expect(entry?.defaultSafe).toBe(true);
    expect(entry?.tools.removed_upstream).toBeUndefined();
  } finally {
    await cleanup(id);
  }
});

test("setAllMcpToolOverrides sets the same enabled value across every named tool in one write", async () => {
  const id = "test_overrides_set_all";
  await cleanup(id);
  try {
    await upsertMcpServer(id, { url: "https://mcp.example.com/mcp" });
    await setMcpToolOverride(id, "tool_c", { trust: "sandboxed" });

    await setAllMcpToolOverrides(id, ["tool_a", "tool_b", "tool_c"], false);

    const entry = (await listMcpServers()).find((s) => s.id === id);
    expect(entry?.tools.tool_a).toEqual({ enabled: false });
    expect(entry?.tools.tool_b).toEqual({ enabled: false });
    // Setting enabled in bulk must not clobber an existing trust override on the same tool.
    expect(entry?.tools.tool_c).toEqual({ enabled: false, trust: "sandboxed" });
  } finally {
    await cleanup(id);
  }
});

test("setAllMcpToolOverrides against an unknown server returns null and writes nothing", async () => {
  expect(await setAllMcpToolOverrides("does_not_exist_at_all", ["a"], false)).toBeNull();
});
